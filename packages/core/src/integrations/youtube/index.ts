import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://www.googleapis.com/youtube/v3'
const UPLOAD_BASE_URL = 'https://www.googleapis.com/upload/youtube/v3'
const ANALYTICS_BASE_URL = 'https://youtubeanalytics.googleapis.com/v2'
const REPORTING_BASE_URL = 'https://youtubereporting.googleapis.com/v1'
const REPORTING_DOWNLOAD_MAX_BYTES = 10 * 1024 * 1024
const REPORTING_TRIGGER_MAX_PAGES = 50

type JsonObject = Record<string, unknown>
type ReportingReport = { id?: string; createTime?: string; [key: string]: unknown }

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    result[key] = value
  }
  return result
}

function queryString(values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  return params.toString()
}

function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

async function readYoutubeResponse(response: Response) {
  if (response.status === 204) return { success: true }
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function youtubeRequest(accessToken: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`YouTube API error (${response.status}): ${error}`)
  }
  return readYoutubeResponse(response)
}

async function googleJsonRequest(
  accessToken: string,
  baseUrl: string,
  apiName: string,
  path: string,
  query?: JsonObject,
  method = 'GET',
  body?: JsonObject,
) {
  const querySuffix = queryString(query ?? {})
  const response = await fetch(`${baseUrl}${path}${querySuffix ? `?${querySuffix}` : ''}`, {
    method,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Accept': 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`${apiName} API error (${response.status}): ${error}`)
  }
  return readYoutubeResponse(response)
}

function youtubeAnalyticsRequest(accessToken: string, path: string, query?: JsonObject, method = 'GET', body?: JsonObject) {
  return googleJsonRequest(accessToken, ANALYTICS_BASE_URL, 'YouTube Analytics', path, query, method, body)
}

function youtubeReportingRequest(accessToken: string, path: string, query?: JsonObject, method = 'GET', body?: JsonObject) {
  return googleJsonRequest(accessToken, REPORTING_BASE_URL, 'YouTube Reporting', path, query, method, body)
}

async function youtubeUploadRequest(accessToken: string, path: string, method: string, body: BodyInit, contentType: string) {
  const response = await fetch(`${UPLOAD_BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Accept': 'application/json',
      'Content-Type': contentType,
    },
    body,
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`YouTube upload API error (${response.status}): ${error}`)
  }
  return readYoutubeResponse(response)
}

function multipartRelatedBody(metadata: JsonObject, media: Uint8Array, mediaType: string) {
  const boundary = `weavz_youtube_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: ${mediaType || 'application/octet-stream'}\r\n\r\n`,
    bytesToArrayBuffer(media),
    `\r\n--${boundary}--\r\n`,
  ], { type: `multipart/related; boundary=${boundary}` })
  return { body, contentType: `multipart/related; boundary=${boundary}` }
}

function accessToken(auth: unknown): string {
  return (auth as unknown as { access_token: string }).access_token
}

function requireConfirm(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

function csv(value?: string): string[] | undefined {
  return value?.split(',').map((item) => item.trim()).filter(Boolean)
}

function analyticsFilter(...values: Array<string | undefined>): string | undefined {
  return values.map((value) => value?.trim()).filter(Boolean).join(';') || undefined
}

function reportingDownloadUrl(value: string): string {
  const url = new URL(value)
  if (
    url.protocol !== 'https:' ||
    url.hostname.toLowerCase() !== 'youtubereporting.googleapis.com' ||
    !url.pathname.startsWith('/v1/media/') ||
    url.searchParams.get('alt') !== 'media'
  ) {
    throw new Error('Report download URL must be a YouTube Reporting API media URL with alt=media.')
  }
  return url.toString()
}

async function readTextWithLimit(response: Response, maxBytes: number): Promise<string> {
  const contentLength = Number(response.headers.get('content-length') ?? 0)
  if (contentLength > maxBytes) {
    throw new Error(`YouTube Reporting report is ${contentLength} bytes, which exceeds the ${maxBytes} byte limit.`)
  }

  if (!response.body) {
    const text = await response.text()
    const size = new TextEncoder().encode(text).byteLength
    if (size > maxBytes) throw new Error(`YouTube Reporting report exceeds the ${maxBytes} byte limit.`)
    return text
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > maxBytes) {
      await reader.cancel()
      throw new Error(`YouTube Reporting report exceeds the ${maxBytes} byte limit.`)
    }
    text += decoder.decode(value, { stream: true })
  }

  text += decoder.decode()
  return text
}

async function listAllReportingReports(
  token: string,
  jobId: string,
  query: { onBehalfOfContentOwner?: string; createdAfter?: string } = {},
): Promise<ReportingReport[]> {
  const reports: ReportingReport[] = []
  let pageToken: string | undefined

  for (let page = 0; page < REPORTING_TRIGGER_MAX_PAGES; page += 1) {
    const data = await youtubeReportingRequest(token, `/jobs/${encodeURIComponent(jobId)}/reports`, cleanObject({
      onBehalfOfContentOwner: query.onBehalfOfContentOwner,
      createdAfter: query.createdAfter,
      pageSize: 100,
      pageToken,
    })) as { reports?: ReportingReport[]; nextPageToken?: string }

    reports.push(...(data.reports ?? []))
    pageToken = data.nextPageToken
    if (!pageToken) return reports
  }

  throw new Error(`YouTube Reporting trigger reached ${REPORTING_TRIGGER_MAX_PAGES} pages for job ${jobId}; narrow the job or poll more frequently.`)
}

function latestReportCreateTime(reports: ReportingReport[], fallback: string): string {
  return reports.reduce((latest, report) => {
    const createTime = typeof report.createTime === 'string' ? report.createTime : undefined
    return createTime && createTime > latest ? createTime : latest
  }, fallback)
}

const searchVideosAction = createAction({
  name: 'search_videos',
  displayName: 'Search Videos',
  description: 'Search for YouTube videos by keyword',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 10 }),
    order: Property.StaticDropdown({
      displayName: 'Order By',
      required: false,
      options: {
        options: [
          { label: 'Relevance', value: 'relevance' },
          { label: 'Date', value: 'date' },
          { label: 'Rating', value: 'rating' },
          { label: 'View Count', value: 'viewCount' },
          { label: 'Title', value: 'title' },
        ],
      },
    }),
    pageToken: Property.ShortText({
      displayName: 'Page Token',
      description: 'Token for next page of results',
      required: false,
    }),
  },
  async run(context) {
    const { query, maxResults, order, pageToken } = context.propsValue as unknown as {
      query: string; maxResults?: number; order?: string; pageToken?: string
    }
    const params = new URLSearchParams()
    params.set('part', 'snippet')
    params.set('type', 'video')
    params.set('q', query)
    params.set('maxResults', String(maxResults ?? 10))
    if (order) params.set('order', order)
    if (pageToken) params.set('pageToken', pageToken)
    return youtubeRequest(accessToken(context.auth), `/search?${params}`)
  },
})

const getVideoAction = createAction({
  name: 'get_video',
  displayName: 'Get Video',
  description: 'Get details of a specific YouTube video by ID',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
  },
  async run(context) {
    const { videoId } = context.propsValue as unknown as { videoId: string }
    const params = new URLSearchParams()
    params.set('part', 'snippet,statistics,contentDetails,status')
    params.set('id', videoId)
    return youtubeRequest(accessToken(context.auth), `/videos?${params}`)
  },
})

const updateVideoAction = createAction({
  name: 'update_video',
  displayName: 'Update Video',
  description: 'Update YouTube video metadata and optional privacy status. Snippet updates require the current title and category ID.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    title: Property.ShortText({
      displayName: 'Title',
      description: 'Required by YouTube when updating the snippet. Use the existing title if only changing other fields.',
      required: true,
    }),
    categoryId: Property.ShortText({
      displayName: 'Category ID',
      description: 'Required by YouTube when updating the snippet, for example 22 for People & Blogs.',
      required: true,
    }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    tags: Property.ShortText({
      displayName: 'Tags',
      description: 'Comma-separated tags. Leave blank to omit tags.',
      required: false,
    }),
    privacyStatus: Property.StaticDropdown({
      displayName: 'Privacy Status',
      required: false,
      options: {
        options: [
          { label: 'Public', value: 'public' },
          { label: 'Private', value: 'private' },
          { label: 'Unlisted', value: 'unlisted' },
        ],
      },
    }),
    madeForKids: Property.Checkbox({ displayName: 'Made For Kids', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      videoId: string
      title: string
      categoryId: string
      description?: string
      tags?: string
      privacyStatus?: string
      madeForKids?: boolean
    }
    const params = new URLSearchParams()
    params.set('part', props.privacyStatus || props.madeForKids !== undefined ? 'snippet,status' : 'snippet')
    return youtubeRequest(accessToken(context.auth), `/videos?${params}`, 'PUT', {
      id: props.videoId,
      snippet: {
        title: props.title,
        categoryId: props.categoryId,
        ...(props.description !== undefined && { description: props.description }),
        ...(props.tags && { tags: csv(props.tags) }),
      },
      ...((props.privacyStatus || props.madeForKids !== undefined) && {
        status: {
          ...(props.privacyStatus && { privacyStatus: props.privacyStatus }),
          ...(props.madeForKids !== undefined && { selfDeclaredMadeForKids: props.madeForKids }),
        },
      }),
    })
  },
})

const deleteVideoAction = createAction({
  name: 'delete_video',
  displayName: 'Delete Video',
  description: 'Permanently delete a YouTube video by ID.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    confirmation: Property.ShortText({
      displayName: 'Confirmation',
      description: 'Type DELETE followed by the video ID, for example DELETE abc123.',
      required: true,
    }),
  },
  async run(context) {
    const { videoId, confirmation } = context.propsValue as unknown as { videoId: string; confirmation: string }
    requireConfirm(confirmation, `DELETE ${videoId}`)
    const params = new URLSearchParams()
    params.set('id', videoId)
    return youtubeRequest(accessToken(context.auth), `/videos?${params}`, 'DELETE')
  },
})

const uploadVideoAction = createAction({
  name: 'upload_video',
  displayName: 'Upload Video',
  description: 'Upload a video file to the authenticated YouTube channel with snippet and status metadata.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'Video File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    categoryId: Property.ShortText({
      displayName: 'Category ID',
      description: 'Use List Video Categories to find valid IDs, for example 22 for People & Blogs.',
      required: true,
    }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags.', required: false }),
    privacyStatus: Property.StaticDropdown({
      displayName: 'Privacy Status',
      required: false,
      defaultValue: 'private',
      options: {
        options: [
          { label: 'Public', value: 'public' },
          { label: 'Private', value: 'private' },
          { label: 'Unlisted', value: 'unlisted' },
        ],
      },
    }),
    defaultLanguage: Property.ShortText({ displayName: 'Default Language', required: false }),
    madeForKids: Property.Checkbox({ displayName: 'Made For Kids', required: false }),
    containsSyntheticMedia: Property.Checkbox({ displayName: 'Contains Synthetic Media', required: false }),
    embeddable: Property.Checkbox({ displayName: 'Embeddable', required: false }),
    publicStatsViewable: Property.Checkbox({ displayName: 'Public Stats Viewable', required: false }),
    publishAt: Property.ShortText({ displayName: 'Publish At', description: 'RFC 3339 timestamp for scheduled private uploads.', required: false }),
    notifySubscribers: Property.Checkbox({ displayName: 'Notify Subscribers', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      file: unknown
      filename?: string
      title: string
      categoryId: string
      description?: string
      tags?: string
      privacyStatus?: string
      defaultLanguage?: string
      madeForKids?: boolean
      containsSyntheticMedia?: boolean
      embeddable?: boolean
      publicStatsViewable?: boolean
      publishAt?: string
      notifySubscribers?: boolean
    }
    const resolved = await resolveFileInput(props.file, { defaultFilename: props.filename || 'youtube-video' })
    const metadata = {
      snippet: cleanObject({
        title: props.title,
        categoryId: props.categoryId,
        description: props.description,
        tags: csv(props.tags),
        defaultLanguage: props.defaultLanguage,
      }),
      status: cleanObject({
        privacyStatus: props.privacyStatus ?? 'private',
        selfDeclaredMadeForKids: props.madeForKids,
        containsSyntheticMedia: props.containsSyntheticMedia,
        embeddable: props.embeddable,
        publicStatsViewable: props.publicStatsViewable,
        publishAt: props.publishAt,
      }),
    }
    const multipart = multipartRelatedBody(metadata, resolved.bytes, resolved.mimeType || 'video/*')
    const params = new URLSearchParams()
    params.set('uploadType', 'multipart')
    params.set('part', 'snippet,status')
    if (props.notifySubscribers !== undefined) params.set('notifySubscribers', String(props.notifySubscribers))
    return youtubeUploadRequest(accessToken(context.auth), `/videos?${params}`, 'POST', multipart.body, multipart.contentType)
  },
})

const setThumbnailAction = createAction({
  name: 'set_thumbnail',
  displayName: 'Set Thumbnail',
  description: 'Upload and set a custom thumbnail image for a video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    image: Property.File({ displayName: 'Thumbnail Image', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { videoId: string; image: unknown; filename?: string }
    const resolved = await resolveFileInput(props.image, { defaultFilename: props.filename || 'youtube-thumbnail' })
    const params = new URLSearchParams()
    params.set('uploadType', 'media')
    params.set('videoId', props.videoId)
    return youtubeUploadRequest(
      accessToken(context.auth),
      `/thumbnails/set?${params}`,
      'POST',
      new Blob([bytesToArrayBuffer(resolved.bytes)], { type: resolved.mimeType || 'application/octet-stream' }),
      resolved.mimeType || 'application/octet-stream',
    )
  },
})

const listVideoCategoriesAction = createAction({
  name: 'list_video_categories',
  displayName: 'List Video Categories',
  description: 'List YouTube video categories for a region.',
  requireAuth: true,
  props: {
    regionCode: Property.ShortText({ displayName: 'Region Code', required: false, defaultValue: 'US' }),
    hl: Property.ShortText({ displayName: 'Language', required: false }),
  },
  async run(context) {
    const { regionCode, hl } = context.propsValue as unknown as { regionCode?: string; hl?: string }
    const params = new URLSearchParams()
    params.set('part', 'snippet')
    params.set('regionCode', regionCode || 'US')
    if (hl) params.set('hl', hl)
    return youtubeRequest(accessToken(context.auth), `/videoCategories?${params}`)
  },
})

const getVideoRatingAction = createAction({
  name: 'get_video_rating',
  displayName: 'Get Video Rating',
  description: 'Get the authenticated user rating for one or more videos.',
  requireAuth: true,
  props: {
    videoIds: Property.ShortText({ displayName: 'Video IDs', description: 'Comma-separated video IDs.', required: true }),
  },
  async run(context) {
    const { videoIds } = context.propsValue as unknown as { videoIds: string }
    const params = new URLSearchParams()
    params.set('id', csv(videoIds)?.join(',') ?? videoIds)
    return youtubeRequest(accessToken(context.auth), `/videos/getRating?${params}`)
  },
})

const rateVideoAction = createAction({
  name: 'rate_video',
  displayName: 'Rate Video',
  description: 'Set the authenticated user rating for a video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    rating: Property.StaticDropdown({
      displayName: 'Rating',
      required: true,
      options: {
        options: [
          { label: 'Like', value: 'like' },
          { label: 'Dislike', value: 'dislike' },
          { label: 'None', value: 'none' },
        ],
      },
    }),
  },
  async run(context) {
    const { videoId, rating } = context.propsValue as unknown as { videoId: string; rating: string }
    const params = new URLSearchParams()
    params.set('id', videoId)
    params.set('rating', rating)
    return youtubeRequest(accessToken(context.auth), `/videos/rate?${params}`, 'POST')
  },
})

const listAbuseReportReasonsAction = createAction({
  name: 'list_abuse_report_reasons',
  displayName: 'List Abuse Report Reasons',
  description: 'List valid YouTube video abuse report reasons.',
  requireAuth: true,
  props: {
    hl: Property.ShortText({ displayName: 'Language', required: false }),
  },
  async run(context) {
    const { hl } = context.propsValue as unknown as { hl?: string }
    const params = new URLSearchParams()
    params.set('part', 'snippet')
    if (hl) params.set('hl', hl)
    return youtubeRequest(accessToken(context.auth), `/videoAbuseReportReasons?${params}`)
  },
})

const reportVideoAbuseAction = createAction({
  name: 'report_video_abuse',
  displayName: 'Report Video Abuse',
  description: 'Report a video for abuse using a reason ID from List Abuse Report Reasons.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    reasonId: Property.ShortText({ displayName: 'Reason ID', required: true }),
    secondaryReasonId: Property.ShortText({ displayName: 'Secondary Reason ID', required: false }),
    comments: Property.LongText({ displayName: 'Comments', required: false }),
    language: Property.ShortText({ displayName: 'Language', required: false }),
    confirmReport: Property.Checkbox({ displayName: 'Confirm Report', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      videoId: string
      reasonId: string
      secondaryReasonId?: string
      comments?: string
      language?: string
      confirmReport?: boolean
    }
    if (props.confirmReport !== true) throw new Error('Confirm Report must be checked before reporting a video.')
    return youtubeRequest(accessToken(context.auth), '/videos/reportAbuse', 'POST', cleanObject({
      videoId: props.videoId,
      reasonId: props.reasonId,
      secondaryReasonId: props.secondaryReasonId,
      comments: props.comments,
      language: props.language,
    }))
  },
})

const listPlaylistsAction = createAction({
  name: 'list_playlists',
  displayName: 'List Playlists',
  description: 'List playlists for the authenticated user\'s channel',
  requireAuth: true,
  props: {
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 25 }),
    pageToken: Property.ShortText({
      displayName: 'Page Token',
      description: 'Token for next page of results',
      required: false,
    }),
  },
  async run(context) {
    const { maxResults, pageToken } = context.propsValue as unknown as { maxResults?: number; pageToken?: string }
    const params = new URLSearchParams()
    params.set('part', 'snippet,contentDetails,status')
    params.set('mine', 'true')
    params.set('maxResults', String(maxResults ?? 25))
    if (pageToken) params.set('pageToken', pageToken)
    return youtubeRequest(accessToken(context.auth), `/playlists?${params}`)
  },
})

const createPlaylistAction = createAction({
  name: 'create_playlist',
  displayName: 'Create Playlist',
  description: 'Create a new YouTube playlist',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    privacyStatus: Property.StaticDropdown({
      displayName: 'Privacy Status',
      required: false,
      options: {
        options: [
          { label: 'Public', value: 'public' },
          { label: 'Private', value: 'private' },
          { label: 'Unlisted', value: 'unlisted' },
        ],
      },
      defaultValue: 'private',
    }),
  },
  async run(context) {
    const { title, description, privacyStatus } = context.propsValue as unknown as {
      title: string; description?: string; privacyStatus?: string
    }
    const params = new URLSearchParams()
    params.set('part', 'snippet,status')
    return youtubeRequest(
      accessToken(context.auth),
      `/playlists?${params}`,
      'POST',
      {
        snippet: { title, ...(description && { description }) },
        status: { privacyStatus: privacyStatus ?? 'private' },
      },
    )
  },
})

const updatePlaylistAction = createAction({
  name: 'update_playlist',
  displayName: 'Update Playlist',
  description: 'Update playlist title, description, or privacy status.',
  requireAuth: true,
  props: {
    playlistId: Property.ShortText({ displayName: 'Playlist ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    privacyStatus: Property.StaticDropdown({
      displayName: 'Privacy Status',
      required: false,
      options: {
        options: [
          { label: 'Public', value: 'public' },
          { label: 'Private', value: 'private' },
          { label: 'Unlisted', value: 'unlisted' },
        ],
      },
    }),
  },
  async run(context) {
    const { playlistId, title, description, privacyStatus } = context.propsValue as unknown as {
      playlistId: string; title: string; description?: string; privacyStatus?: string
    }
    const params = new URLSearchParams()
    params.set('part', privacyStatus ? 'snippet,status' : 'snippet')
    return youtubeRequest(accessToken(context.auth), `/playlists?${params}`, 'PUT', {
      id: playlistId,
      snippet: { title, ...(description !== undefined && { description }) },
      ...(privacyStatus && { status: { privacyStatus } }),
    })
  },
})

const deletePlaylistAction = createAction({
  name: 'delete_playlist',
  displayName: 'Delete Playlist',
  description: 'Delete a playlist by ID.',
  requireAuth: true,
  props: {
    playlistId: Property.ShortText({ displayName: 'Playlist ID', required: true }),
    confirmation: Property.ShortText({
      displayName: 'Confirmation',
      description: 'Type DELETE followed by the playlist ID.',
      required: true,
    }),
  },
  async run(context) {
    const { playlistId, confirmation } = context.propsValue as unknown as { playlistId: string; confirmation: string }
    requireConfirm(confirmation, `DELETE ${playlistId}`)
    const params = new URLSearchParams()
    params.set('id', playlistId)
    return youtubeRequest(accessToken(context.auth), `/playlists?${params}`, 'DELETE')
  },
})

const addToPlaylistAction = createAction({
  name: 'add_to_playlist',
  displayName: 'Add Video to Playlist',
  description: 'Add a video to an existing YouTube playlist',
  requireAuth: true,
  props: {
    playlistId: Property.ShortText({ displayName: 'Playlist ID', required: true }),
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    position: Property.Number({
      displayName: 'Position',
      description: 'Position in the playlist (0-based). Leave blank to add at end.',
      required: false,
    }),
  },
  async run(context) {
    const { playlistId, videoId, position } = context.propsValue as unknown as {
      playlistId: string; videoId: string; position?: number
    }
    const params = new URLSearchParams()
    params.set('part', 'snippet')
    return youtubeRequest(
      accessToken(context.auth),
      `/playlistItems?${params}`,
      'POST',
      {
        snippet: {
          playlistId,
          resourceId: { kind: 'youtube#video', videoId },
          ...(position !== undefined && { position }),
        },
      },
    )
  },
})

const listPlaylistItemsAction = createAction({
  name: 'list_playlist_items',
  displayName: 'List Playlist Items',
  description: 'List videos in a playlist with pagination.',
  requireAuth: true,
  props: {
    playlistId: Property.ShortText({ displayName: 'Playlist ID', required: true }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 25 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { playlistId, maxResults, pageToken } = context.propsValue as unknown as {
      playlistId: string; maxResults?: number; pageToken?: string
    }
    const params = new URLSearchParams()
    params.set('part', 'snippet,contentDetails,status')
    params.set('playlistId', playlistId)
    params.set('maxResults', String(maxResults ?? 25))
    if (pageToken) params.set('pageToken', pageToken)
    return youtubeRequest(accessToken(context.auth), `/playlistItems?${params}`)
  },
})

const updatePlaylistItemAction = createAction({
  name: 'update_playlist_item',
  displayName: 'Update Playlist Item',
  description: 'Move an existing playlist item to a new position.',
  requireAuth: true,
  props: {
    playlistItemId: Property.ShortText({ displayName: 'Playlist Item ID', required: true }),
    playlistId: Property.ShortText({ displayName: 'Playlist ID', required: true }),
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    position: Property.Number({ displayName: 'Position', description: '0-based playlist position.', required: true }),
  },
  async run(context) {
    const { playlistItemId, playlistId, videoId, position } = context.propsValue as unknown as {
      playlistItemId: string; playlistId: string; videoId: string; position: number
    }
    const params = new URLSearchParams()
    params.set('part', 'snippet')
    return youtubeRequest(accessToken(context.auth), `/playlistItems?${params}`, 'PUT', {
      id: playlistItemId,
      snippet: {
        playlistId,
        position,
        resourceId: { kind: 'youtube#video', videoId },
      },
    })
  },
})

const deletePlaylistItemAction = createAction({
  name: 'delete_playlist_item',
  displayName: 'Delete Playlist Item',
  description: 'Remove one video from a playlist by playlist item ID.',
  requireAuth: true,
  props: {
    playlistItemId: Property.ShortText({ displayName: 'Playlist Item ID', required: true }),
    confirmation: Property.ShortText({
      displayName: 'Confirmation',
      description: 'Type DELETE followed by the playlist item ID.',
      required: true,
    }),
  },
  async run(context) {
    const { playlistItemId, confirmation } = context.propsValue as unknown as { playlistItemId: string; confirmation: string }
    requireConfirm(confirmation, `DELETE ${playlistItemId}`)
    const params = new URLSearchParams()
    params.set('id', playlistItemId)
    return youtubeRequest(accessToken(context.auth), `/playlistItems?${params}`, 'DELETE')
  },
})

const listChannelVideosAction = createAction({
  name: 'list_channel_videos',
  displayName: 'List Channel Videos',
  description: 'List videos uploaded to the authenticated user\'s channel',
  requireAuth: true,
  props: {
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 25 }),
    pageToken: Property.ShortText({
      displayName: 'Page Token',
      description: 'Token for next page of results',
      required: false,
    }),
  },
  async run(context) {
    const { maxResults, pageToken } = context.propsValue as unknown as { maxResults?: number; pageToken?: string }
    const token = accessToken(context.auth)

    // First get the authenticated user's channel to find uploads playlist
    const channelParams = new URLSearchParams()
    channelParams.set('part', 'contentDetails')
    channelParams.set('mine', 'true')
    const channelData = await youtubeRequest(token, `/channels?${channelParams}`) as {
      items?: Array<{ contentDetails: { relatedPlaylists: { uploads: string } } }>
    }

    const uploadsPlaylistId = channelData.items?.[0]?.contentDetails?.relatedPlaylists?.uploads
    if (!uploadsPlaylistId) throw new Error('Could not find uploads playlist for channel')

    const params = new URLSearchParams()
    params.set('part', 'snippet,contentDetails')
    params.set('playlistId', uploadsPlaylistId)
    params.set('maxResults', String(maxResults ?? 25))
    if (pageToken) params.set('pageToken', pageToken)
    return youtubeRequest(token, `/playlistItems?${params}`)
  },
})

const listCommentThreadsAction = createAction({
  name: 'list_comment_threads',
  displayName: 'List Comment Threads',
  description: 'List top-level comment threads for a video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 20 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
    order: Property.StaticDropdown({
      displayName: 'Order',
      required: false,
      defaultValue: 'time',
      options: { options: [{ label: 'Time', value: 'time' }, { label: 'Relevance', value: 'relevance' }] },
    }),
  },
  async run(context) {
    const { videoId, maxResults, pageToken, order } = context.propsValue as unknown as {
      videoId: string; maxResults?: number; pageToken?: string; order?: string
    }
    const params = new URLSearchParams()
    params.set('part', 'snippet,replies')
    params.set('videoId', videoId)
    params.set('maxResults', String(maxResults ?? 20))
    params.set('order', order ?? 'time')
    if (pageToken) params.set('pageToken', pageToken)
    return youtubeRequest(accessToken(context.auth), `/commentThreads?${params}`)
  },
})

const listCommentRepliesAction = createAction({
  name: 'list_comment_replies',
  displayName: 'List Comment Replies',
  description: 'List replies to a top-level YouTube comment.',
  requireAuth: true,
  props: {
    parentCommentId: Property.ShortText({ displayName: 'Parent Comment ID', required: true }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 20 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { parentCommentId, maxResults, pageToken } = context.propsValue as unknown as {
      parentCommentId: string; maxResults?: number; pageToken?: string
    }
    const params = new URLSearchParams()
    params.set('part', 'snippet')
    params.set('parentId', parentCommentId)
    params.set('maxResults', String(maxResults ?? 20))
    if (pageToken) params.set('pageToken', pageToken)
    return youtubeRequest(accessToken(context.auth), `/comments?${params}`)
  },
})

const createTopLevelCommentAction = createAction({
  name: 'create_top_level_comment',
  displayName: 'Create Top-Level Comment',
  description: 'Create a new top-level comment on a YouTube video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    text: Property.LongText({ displayName: 'Comment Text', required: true }),
  },
  async run(context) {
    const { videoId, text } = context.propsValue as unknown as { videoId: string; text: string }
    const params = new URLSearchParams()
    params.set('part', 'snippet')
    return youtubeRequest(accessToken(context.auth), `/commentThreads?${params}`, 'POST', {
      snippet: {
        videoId,
        topLevelComment: { snippet: { textOriginal: text } },
      },
    })
  },
})

const replyToCommentAction = createAction({
  name: 'reply_to_comment',
  displayName: 'Reply to Comment',
  description: 'Reply to a top-level YouTube comment.',
  requireAuth: true,
  props: {
    parentCommentId: Property.ShortText({ displayName: 'Parent Comment ID', required: true }),
    text: Property.LongText({ displayName: 'Reply Text', required: true }),
  },
  async run(context) {
    const { parentCommentId, text } = context.propsValue as unknown as { parentCommentId: string; text: string }
    const params = new URLSearchParams()
    params.set('part', 'snippet')
    return youtubeRequest(accessToken(context.auth), `/comments?${params}`, 'POST', {
      snippet: { parentId: parentCommentId, textOriginal: text },
    })
  },
})

const updateCommentAction = createAction({
  name: 'update_comment',
  displayName: 'Update Comment',
  description: 'Update the text of a YouTube comment owned by the authenticated channel.',
  requireAuth: true,
  props: {
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    text: Property.LongText({ displayName: 'Comment Text', required: true }),
  },
  async run(context) {
    const { commentId, text } = context.propsValue as unknown as { commentId: string; text: string }
    const params = new URLSearchParams()
    params.set('part', 'snippet')
    return youtubeRequest(accessToken(context.auth), `/comments?${params}`, 'PUT', {
      id: commentId,
      snippet: { textOriginal: text },
    })
  },
})

const setCommentModerationStatusAction = createAction({
  name: 'set_comment_moderation_status',
  displayName: 'Set Comment Moderation Status',
  description: 'Approve, reject, or hold comments for review.',
  requireAuth: true,
  props: {
    commentIds: Property.ShortText({
      displayName: 'Comment IDs',
      description: 'Comma-separated comment IDs.',
      required: true,
    }),
    moderationStatus: Property.StaticDropdown({
      displayName: 'Moderation Status',
      required: true,
      options: {
        options: [
          { label: 'Held for Review', value: 'heldForReview' },
          { label: 'Likely Spam', value: 'likelySpam' },
          { label: 'Published', value: 'published' },
          { label: 'Rejected', value: 'rejected' },
        ],
      },
    }),
    banAuthor: Property.Checkbox({
      displayName: 'Ban Author',
      description: 'When rejecting, also ban the comment author from future comments on the channel.',
      required: false,
    }),
  },
  async run(context) {
    const { commentIds, moderationStatus, banAuthor } = context.propsValue as unknown as {
      commentIds: string; moderationStatus: string; banAuthor?: boolean
    }
    const params = new URLSearchParams()
    params.set('id', csv(commentIds)?.join(',') ?? commentIds)
    params.set('moderationStatus', moderationStatus)
    if (banAuthor !== undefined) params.set('banAuthor', String(banAuthor))
    return youtubeRequest(accessToken(context.auth), `/comments/setModerationStatus?${params}`, 'POST')
  },
})

const deleteCommentAction = createAction({
  name: 'delete_comment',
  displayName: 'Delete Comment',
  description: 'Delete a YouTube comment by ID.',
  requireAuth: true,
  props: {
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    confirmation: Property.ShortText({
      displayName: 'Confirmation',
      description: 'Type DELETE followed by the comment ID.',
      required: true,
    }),
  },
  async run(context) {
    const { commentId, confirmation } = context.propsValue as unknown as { commentId: string; confirmation: string }
    requireConfirm(confirmation, `DELETE ${commentId}`)
    const params = new URLSearchParams()
    params.set('id', commentId)
    return youtubeRequest(accessToken(context.auth), `/comments?${params}`, 'DELETE')
  },
})

const listCaptionsAction = createAction({
  name: 'list_captions',
  displayName: 'List Captions',
  description: 'List caption tracks for a video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
  },
  async run(context) {
    const { videoId } = context.propsValue as unknown as { videoId: string }
    const params = new URLSearchParams()
    params.set('part', 'snippet')
    params.set('videoId', videoId)
    return youtubeRequest(accessToken(context.auth), `/captions?${params}`)
  },
})

const insertCaptionAction = createAction({
  name: 'insert_caption',
  displayName: 'Insert Caption',
  description: 'Upload a caption track for a YouTube video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    language: Property.ShortText({ displayName: 'Language', description: 'BCP-47 language code, for example en or en-US.', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    file: Property.File({ displayName: 'Caption File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    draft: Property.Checkbox({ displayName: 'Draft', required: false }),
    sync: Property.Checkbox({ displayName: 'Auto Sync', description: 'Ask YouTube to synchronize untimed transcript text.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      videoId: string
      language: string
      name: string
      file: unknown
      filename?: string
      draft?: boolean
      sync?: boolean
    }
    const resolved = await resolveFileInput(props.file, { defaultFilename: props.filename || 'youtube-caption.vtt', defaultMimeType: 'text/vtt' })
    const metadata = {
      snippet: cleanObject({
        videoId: props.videoId,
        language: props.language,
        name: props.name,
        isDraft: props.draft,
      }),
    }
    const multipart = multipartRelatedBody(metadata, resolved.bytes, resolved.mimeType || 'text/plain')
    const params = new URLSearchParams()
    params.set('uploadType', 'multipart')
    params.set('part', 'snippet')
    if (props.sync !== undefined) params.set('sync', String(props.sync))
    return youtubeUploadRequest(accessToken(context.auth), `/captions?${params}`, 'POST', multipart.body, multipart.contentType)
  },
})

const updateCaptionAction = createAction({
  name: 'update_caption',
  displayName: 'Update Caption',
  description: 'Replace a caption track file and metadata.',
  requireAuth: true,
  props: {
    captionId: Property.ShortText({ displayName: 'Caption ID', required: true }),
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    language: Property.ShortText({ displayName: 'Language', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    file: Property.File({ displayName: 'Caption File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    draft: Property.Checkbox({ displayName: 'Draft', required: false }),
    sync: Property.Checkbox({ displayName: 'Auto Sync', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      captionId: string
      videoId: string
      language: string
      name: string
      file: unknown
      filename?: string
      draft?: boolean
      sync?: boolean
    }
    const resolved = await resolveFileInput(props.file, { defaultFilename: props.filename || 'youtube-caption.vtt', defaultMimeType: 'text/vtt' })
    const metadata = {
      id: props.captionId,
      snippet: cleanObject({
        videoId: props.videoId,
        language: props.language,
        name: props.name,
        isDraft: props.draft,
      }),
    }
    const multipart = multipartRelatedBody(metadata, resolved.bytes, resolved.mimeType || 'text/plain')
    const params = new URLSearchParams()
    params.set('uploadType', 'multipart')
    params.set('part', 'snippet')
    if (props.sync !== undefined) params.set('sync', String(props.sync))
    return youtubeUploadRequest(accessToken(context.auth), `/captions?${params}`, 'PUT', multipart.body, multipart.contentType)
  },
})

const downloadCaptionAction = createAction({
  name: 'download_caption',
  displayName: 'Download Caption',
  description: 'Download a caption track body as text when the authenticated channel has access.',
  requireAuth: true,
  props: {
    captionId: Property.ShortText({ displayName: 'Caption ID', required: true }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      options: {
        options: [
          { label: 'Default', value: '' },
          { label: 'SRT', value: 'srt' },
          { label: 'TTML', value: 'ttml' },
          { label: 'VTT', value: 'vtt' },
        ],
      },
    }),
    translateTo: Property.ShortText({
      displayName: 'Translate To',
      description: 'Optional target language code for YouTube caption translation.',
      required: false,
    }),
  },
  async run(context) {
    const { captionId, format, translateTo } = context.propsValue as unknown as {
      captionId: string; format?: string; translateTo?: string
    }
    const params = new URLSearchParams()
    if (format) params.set('tfmt', format)
    if (translateTo) params.set('tlang', translateTo)
    const suffix = params.toString() ? `?${params}` : ''
    return youtubeRequest(accessToken(context.auth), `/captions/${encodeURIComponent(captionId)}${suffix}`)
  },
})

const deleteCaptionAction = createAction({
  name: 'delete_caption',
  displayName: 'Delete Caption',
  description: 'Delete a caption track by ID.',
  requireAuth: true,
  props: {
    captionId: Property.ShortText({ displayName: 'Caption ID', required: true }),
    confirmation: Property.ShortText({
      displayName: 'Confirmation',
      description: 'Type DELETE followed by the caption ID.',
      required: true,
    }),
  },
  async run(context) {
    const { captionId, confirmation } = context.propsValue as unknown as { captionId: string; confirmation: string }
    requireConfirm(confirmation, `DELETE ${captionId}`)
    const params = new URLSearchParams()
    params.set('id', captionId)
    return youtubeRequest(accessToken(context.auth), `/captions?${params}`, 'DELETE')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the YouTube Data API v3',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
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
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({
      displayName: 'Confirm Mutation',
      description: 'Required for POST, PUT, PATCH, and DELETE custom calls.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { method, path, body, confirmMutation } = context.propsValue as unknown as {
      method: string; path: string; body?: Record<string, unknown>; confirmMutation?: boolean
    }
    if (method !== 'GET' && confirmMutation !== true) {
      throw new Error('Confirm Mutation must be checked for non-GET custom API calls.')
    }
    return youtubeRequest(accessToken(context.auth), path, method, body ?? undefined)
  },
})

const queryAnalyticsReportAction = createAction({
  name: 'query_analytics_report',
  displayName: 'Query Analytics Report',
  description: 'Run a custom YouTube Analytics reports.query request for channel or content-owner analytics.',
  requireAuth: true,
  props: {
    ids: Property.ShortText({ displayName: 'IDs', description: 'For example channel==MINE, channel==CHANNEL_ID, or contentOwner==OWNER_NAME.', required: true, defaultValue: 'channel==MINE' }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    metrics: Property.LongText({ displayName: 'Metrics', description: 'Comma-separated YouTube Analytics metrics, for example views,estimatedMinutesWatched,likes.', required: true }),
    dimensions: Property.ShortText({ displayName: 'Dimensions', description: 'Comma-separated dimensions, for example day,country,video.', required: false }),
    filters: Property.LongText({ displayName: 'Filters', description: 'Semicolon-separated filters, for example video==VIDEO_ID;country==US.', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'Comma-separated dimensions or metrics. Prefix with - for descending.', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false }),
    startIndex: Property.Number({ displayName: 'Start Index', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', description: 'ISO 4217 currency code for revenue metrics, default USD.', required: false }),
    includeHistoricalChannelData: Property.Checkbox({ displayName: 'Include Historical Channel Data', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      ids: string; startDate: string; endDate: string; metrics: string; dimensions?: string; filters?: string; sort?: string
      maxResults?: number; startIndex?: number; currency?: string; includeHistoricalChannelData?: boolean
    }
    return youtubeAnalyticsRequest(accessToken(context.auth), '/reports', cleanObject({
      ids: props.ids,
      startDate: props.startDate,
      endDate: props.endDate,
      metrics: props.metrics,
      dimensions: props.dimensions,
      filters: props.filters,
      sort: props.sort,
      maxResults: props.maxResults,
      startIndex: props.startIndex,
      currency: props.currency,
      includeHistoricalChannelData: props.includeHistoricalChannelData,
    }))
  },
})

const getChannelAnalyticsSummaryAction = createAction({
  name: 'get_channel_analytics_summary',
  displayName: 'Get Channel Analytics Summary',
  description: 'Get channel-level views, watch time, engagement, and subscriber metrics over a date range.',
  requireAuth: true,
  props: {
    ids: Property.ShortText({ displayName: 'IDs', required: false, defaultValue: 'channel==MINE' }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    dimensions: Property.ShortText({ displayName: 'Dimensions', description: 'Optional dimensions such as day.', required: false }),
    metrics: Property.LongText({
      displayName: 'Metrics',
      required: false,
      defaultValue: 'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,comments,shares,subscribersGained,subscribersLost',
    }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      ids?: string; startDate: string; endDate: string; dimensions?: string; metrics?: string; sort?: string; maxResults?: number
    }
    return youtubeAnalyticsRequest(accessToken(context.auth), '/reports', cleanObject({
      ids: props.ids || 'channel==MINE',
      startDate: props.startDate,
      endDate: props.endDate,
      metrics: props.metrics || 'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,comments,shares,subscribersGained,subscribersLost',
      dimensions: props.dimensions,
      sort: props.sort,
      maxResults: props.maxResults,
    }))
  },
})

const getVideoAnalyticsAction = createAction({
  name: 'get_video_analytics',
  displayName: 'Get Video Analytics',
  description: 'Get private YouTube Analytics metrics for a single video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    ids: Property.ShortText({ displayName: 'IDs', required: false, defaultValue: 'channel==MINE' }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    dimensions: Property.ShortText({ displayName: 'Dimensions', required: false, defaultValue: 'day' }),
    metrics: Property.LongText({
      displayName: 'Metrics',
      required: false,
      defaultValue: 'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,comments,shares',
    }),
    filters: Property.LongText({ displayName: 'Additional Filters', description: 'Optional semicolon-separated filters appended after the video filter.', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      videoId: string; ids?: string; startDate: string; endDate: string; dimensions?: string; metrics?: string; filters?: string; sort?: string; maxResults?: number
    }
    return youtubeAnalyticsRequest(accessToken(context.auth), '/reports', cleanObject({
      ids: props.ids || 'channel==MINE',
      startDate: props.startDate,
      endDate: props.endDate,
      metrics: props.metrics || 'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,comments,shares',
      dimensions: props.dimensions || 'day',
      filters: analyticsFilter(`video==${props.videoId}`, props.filters),
      sort: props.sort,
      maxResults: props.maxResults,
    }))
  },
})

const getAnalyticsByCountryAction = createAction({
  name: 'get_analytics_by_country',
  displayName: 'Get Analytics by Country',
  description: 'Break down YouTube Analytics metrics by viewer country.',
  requireAuth: true,
  props: {
    ids: Property.ShortText({ displayName: 'IDs', required: false, defaultValue: 'channel==MINE' }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    metrics: Property.LongText({ displayName: 'Metrics', required: false, defaultValue: 'views,estimatedMinutesWatched,averageViewDuration' }),
    filters: Property.LongText({ displayName: 'Filters', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false, defaultValue: '-views' }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      ids?: string; startDate: string; endDate: string; metrics?: string; filters?: string; sort?: string; maxResults?: number
    }
    return youtubeAnalyticsRequest(accessToken(context.auth), '/reports', cleanObject({
      ids: props.ids || 'channel==MINE',
      startDate: props.startDate,
      endDate: props.endDate,
      metrics: props.metrics || 'views,estimatedMinutesWatched,averageViewDuration',
      dimensions: 'country',
      filters: props.filters,
      sort: props.sort || '-views',
      maxResults: props.maxResults ?? 25,
    }))
  },
})

const getAnalyticsByTrafficSourceAction = createAction({
  name: 'get_analytics_by_traffic_source',
  displayName: 'Get Analytics by Traffic Source',
  description: 'Break down YouTube Analytics metrics by traffic source type, optionally for a single video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: false }),
    ids: Property.ShortText({ displayName: 'IDs', required: false, defaultValue: 'channel==MINE' }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    metrics: Property.LongText({ displayName: 'Metrics', required: false, defaultValue: 'views,estimatedMinutesWatched' }),
    filters: Property.LongText({ displayName: 'Additional Filters', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false, defaultValue: '-views' }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      videoId?: string; ids?: string; startDate: string; endDate: string; metrics?: string; filters?: string; sort?: string; maxResults?: number
    }
    return youtubeAnalyticsRequest(accessToken(context.auth), '/reports', cleanObject({
      ids: props.ids || 'channel==MINE',
      startDate: props.startDate,
      endDate: props.endDate,
      metrics: props.metrics || 'views,estimatedMinutesWatched',
      dimensions: 'insightTrafficSourceType',
      filters: analyticsFilter(props.videoId ? `video==${props.videoId}` : undefined, props.filters),
      sort: props.sort || '-views',
      maxResults: props.maxResults ?? 25,
    }))
  },
})

const getSubscriberAnalyticsAction = createAction({
  name: 'get_subscriber_analytics',
  displayName: 'Get Subscriber Analytics',
  description: 'Get subscribers gained and lost over time or another Analytics dimension.',
  requireAuth: true,
  props: {
    ids: Property.ShortText({ displayName: 'IDs', required: false, defaultValue: 'channel==MINE' }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    dimensions: Property.ShortText({ displayName: 'Dimensions', required: false, defaultValue: 'day' }),
    filters: Property.LongText({ displayName: 'Filters', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false, defaultValue: 'day' }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      ids?: string; startDate: string; endDate: string; dimensions?: string; filters?: string; sort?: string; maxResults?: number
    }
    return youtubeAnalyticsRequest(accessToken(context.auth), '/reports', cleanObject({
      ids: props.ids || 'channel==MINE',
      startDate: props.startDate,
      endDate: props.endDate,
      metrics: 'subscribersGained,subscribersLost',
      dimensions: props.dimensions || 'day',
      filters: props.filters,
      sort: props.sort || 'day',
      maxResults: props.maxResults,
    }))
  },
})

const getRevenueAnalyticsAction = createAction({
  name: 'get_revenue_analytics',
  displayName: 'Get Revenue Analytics',
  description: 'Get estimated YouTube revenue and ad performance metrics. Requires the monetary analytics OAuth scope.',
  requireAuth: true,
  props: {
    ids: Property.ShortText({ displayName: 'IDs', required: false, defaultValue: 'channel==MINE' }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    dimensions: Property.ShortText({ displayName: 'Dimensions', required: false, defaultValue: 'day' }),
    metrics: Property.LongText({ displayName: 'Metrics', required: false, defaultValue: 'estimatedRevenue,estimatedAdRevenue,grossRevenue,cpm,playbackBasedCpm' }),
    filters: Property.LongText({ displayName: 'Filters', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false, defaultValue: 'day' }),
    currency: Property.ShortText({ displayName: 'Currency', required: false, defaultValue: 'USD' }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      ids?: string; startDate: string; endDate: string; dimensions?: string; metrics?: string; filters?: string; sort?: string; currency?: string; maxResults?: number
    }
    return youtubeAnalyticsRequest(accessToken(context.auth), '/reports', cleanObject({
      ids: props.ids || 'channel==MINE',
      startDate: props.startDate,
      endDate: props.endDate,
      metrics: props.metrics || 'estimatedRevenue,estimatedAdRevenue,grossRevenue,cpm,playbackBasedCpm',
      dimensions: props.dimensions || 'day',
      filters: props.filters,
      sort: props.sort || 'day',
      currency: props.currency || 'USD',
      maxResults: props.maxResults,
    }))
  },
})

const listAnalyticsGroupsAction = createAction({
  name: 'list_analytics_groups',
  displayName: 'List Analytics Groups',
  description: 'List YouTube Analytics groups owned by the authenticated account or fetch specific group IDs.',
  requireAuth: true,
  props: {
    groupIds: Property.ShortText({ displayName: 'Group IDs', description: 'Comma-separated group IDs. Leave blank to list groups owned by the account.', required: false }),
    onBehalfOfContentOwner: Property.ShortText({ displayName: 'On Behalf Of Content Owner', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { groupIds?: string; onBehalfOfContentOwner?: string; pageToken?: string }
    return youtubeAnalyticsRequest(accessToken(context.auth), '/groups', cleanObject({
      id: csv(props.groupIds)?.join(','),
      mine: props.groupIds ? undefined : true,
      onBehalfOfContentOwner: props.onBehalfOfContentOwner,
      pageToken: props.pageToken,
    }))
  },
})

const createAnalyticsGroupAction = createAction({
  name: 'create_analytics_group',
  displayName: 'Create Analytics Group',
  description: 'Create a YouTube Analytics group for channels, playlists, videos, or partner assets.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    itemType: Property.StaticDropdown({
      displayName: 'Item Type',
      required: true,
      options: {
        options: [
          { label: 'Channel', value: 'youtube#channel' },
          { label: 'Playlist', value: 'youtube#playlist' },
          { label: 'Video', value: 'youtube#video' },
          { label: 'Partner Asset', value: 'youtubePartner#asset' },
        ],
      },
    }),
    onBehalfOfContentOwner: Property.ShortText({ displayName: 'On Behalf Of Content Owner', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { title: string; itemType: string; onBehalfOfContentOwner?: string }
    return youtubeAnalyticsRequest(accessToken(context.auth), '/groups', cleanObject({
      onBehalfOfContentOwner: props.onBehalfOfContentOwner,
    }), 'POST', {
      snippet: { title: props.title },
      contentDetails: { itemType: props.itemType },
    })
  },
})

const updateAnalyticsGroupAction = createAction({
  name: 'update_analytics_group',
  displayName: 'Update Analytics Group',
  description: 'Rename a YouTube Analytics group.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    onBehalfOfContentOwner: Property.ShortText({ displayName: 'On Behalf Of Content Owner', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { groupId: string; title: string; onBehalfOfContentOwner?: string }
    return youtubeAnalyticsRequest(accessToken(context.auth), '/groups', cleanObject({
      onBehalfOfContentOwner: props.onBehalfOfContentOwner,
    }), 'PUT', {
      id: props.groupId,
      snippet: { title: props.title },
    })
  },
})

const deleteAnalyticsGroupAction = createAction({
  name: 'delete_analytics_group',
  displayName: 'Delete Analytics Group',
  description: 'Delete a YouTube Analytics group by ID.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    onBehalfOfContentOwner: Property.ShortText({ displayName: 'On Behalf Of Content Owner', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the group ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { groupId: string; onBehalfOfContentOwner?: string; confirmation: string }
    requireConfirm(props.confirmation, `DELETE ${props.groupId}`)
    return youtubeAnalyticsRequest(accessToken(context.auth), '/groups', cleanObject({
      id: props.groupId,
      onBehalfOfContentOwner: props.onBehalfOfContentOwner,
    }), 'DELETE')
  },
})

const listAnalyticsGroupItemsAction = createAction({
  name: 'list_analytics_group_items',
  displayName: 'List Analytics Group Items',
  description: 'List items in a YouTube Analytics group.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    onBehalfOfContentOwner: Property.ShortText({ displayName: 'On Behalf Of Content Owner', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { groupId: string; onBehalfOfContentOwner?: string }
    return youtubeAnalyticsRequest(accessToken(context.auth), '/groupItems', cleanObject({
      groupId: props.groupId,
      onBehalfOfContentOwner: props.onBehalfOfContentOwner,
    }))
  },
})

const addAnalyticsGroupItemAction = createAction({
  name: 'add_analytics_group_item',
  displayName: 'Add Analytics Group Item',
  description: 'Add a channel, playlist, video, or partner asset to a YouTube Analytics group.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    resourceKind: Property.StaticDropdown({
      displayName: 'Resource Kind',
      required: true,
      options: {
        options: [
          { label: 'Channel', value: 'youtube#channel' },
          { label: 'Playlist', value: 'youtube#playlist' },
          { label: 'Video', value: 'youtube#video' },
          { label: 'Partner Asset', value: 'youtubePartner#asset' },
        ],
      },
    }),
    resourceId: Property.ShortText({ displayName: 'Resource ID', required: true }),
    onBehalfOfContentOwner: Property.ShortText({ displayName: 'On Behalf Of Content Owner', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { groupId: string; resourceKind: string; resourceId: string; onBehalfOfContentOwner?: string }
    return youtubeAnalyticsRequest(accessToken(context.auth), '/groupItems', cleanObject({
      onBehalfOfContentOwner: props.onBehalfOfContentOwner,
    }), 'POST', {
      groupId: props.groupId,
      resource: { kind: props.resourceKind, id: props.resourceId },
    })
  },
})

const deleteAnalyticsGroupItemAction = createAction({
  name: 'delete_analytics_group_item',
  displayName: 'Delete Analytics Group Item',
  description: 'Remove an item from a YouTube Analytics group by group item ID.',
  requireAuth: true,
  props: {
    groupItemId: Property.ShortText({ displayName: 'Group Item ID', required: true }),
    onBehalfOfContentOwner: Property.ShortText({ displayName: 'On Behalf Of Content Owner', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the group item ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { groupItemId: string; onBehalfOfContentOwner?: string; confirmation: string }
    requireConfirm(props.confirmation, `DELETE ${props.groupItemId}`)
    return youtubeAnalyticsRequest(accessToken(context.auth), '/groupItems', cleanObject({
      id: props.groupItemId,
      onBehalfOfContentOwner: props.onBehalfOfContentOwner,
    }), 'DELETE')
  },
})

const listReportingReportTypesAction = createAction({
  name: 'list_reporting_report_types',
  displayName: 'List Reporting Report Types',
  description: 'List YouTube Reporting API report types available to the channel or content owner.',
  requireAuth: true,
  props: {
    onBehalfOfContentOwner: Property.ShortText({ displayName: 'On Behalf Of Content Owner', required: false }),
    includeSystemManaged: Property.Checkbox({ displayName: 'Include System-Managed Reports', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { onBehalfOfContentOwner?: string; includeSystemManaged?: boolean; pageSize?: number; pageToken?: string }
    return youtubeReportingRequest(accessToken(context.auth), '/reportTypes', cleanObject(props as unknown as JsonObject))
  },
})

const createReportingJobAction = createAction({
  name: 'create_reporting_job',
  displayName: 'Create Reporting Job',
  description: 'Create a daily YouTube Reporting API job for a report type.',
  requireAuth: true,
  props: {
    reportTypeId: Property.ShortText({ displayName: 'Report Type ID', required: true }),
    name: Property.ShortText({ displayName: 'Job Name', required: true }),
    onBehalfOfContentOwner: Property.ShortText({ displayName: 'On Behalf Of Content Owner', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { reportTypeId: string; name: string; onBehalfOfContentOwner?: string }
    return youtubeReportingRequest(accessToken(context.auth), '/jobs', cleanObject({
      onBehalfOfContentOwner: props.onBehalfOfContentOwner,
    }), 'POST', {
      reportTypeId: props.reportTypeId,
      name: props.name,
    })
  },
})

const listReportingJobsAction = createAction({
  name: 'list_reporting_jobs',
  displayName: 'List Reporting Jobs',
  description: 'List YouTube Reporting API jobs for the channel or content owner.',
  requireAuth: true,
  props: {
    onBehalfOfContentOwner: Property.ShortText({ displayName: 'On Behalf Of Content Owner', required: false }),
    includeSystemManaged: Property.Checkbox({ displayName: 'Include System-Managed Jobs', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { onBehalfOfContentOwner?: string; includeSystemManaged?: boolean; pageSize?: number; pageToken?: string }
    return youtubeReportingRequest(accessToken(context.auth), '/jobs', cleanObject(props as unknown as JsonObject))
  },
})

const getReportingJobAction = createAction({
  name: 'get_reporting_job',
  displayName: 'Get Reporting Job',
  description: 'Get metadata for a YouTube Reporting API job.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    onBehalfOfContentOwner: Property.ShortText({ displayName: 'On Behalf Of Content Owner', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { jobId: string; onBehalfOfContentOwner?: string }
    return youtubeReportingRequest(accessToken(context.auth), `/jobs/${encodeURIComponent(props.jobId)}`, cleanObject({
      onBehalfOfContentOwner: props.onBehalfOfContentOwner,
    }))
  },
})

const deleteReportingJobAction = createAction({
  name: 'delete_reporting_job',
  displayName: 'Delete Reporting Job',
  description: 'Delete a YouTube Reporting API job.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    onBehalfOfContentOwner: Property.ShortText({ displayName: 'On Behalf Of Content Owner', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the job ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { jobId: string; onBehalfOfContentOwner?: string; confirmation: string }
    requireConfirm(props.confirmation, `DELETE ${props.jobId}`)
    return youtubeReportingRequest(accessToken(context.auth), `/jobs/${encodeURIComponent(props.jobId)}`, cleanObject({
      onBehalfOfContentOwner: props.onBehalfOfContentOwner,
    }), 'DELETE')
  },
})

const listReportingReportsAction = createAction({
  name: 'list_reporting_reports',
  displayName: 'List Reporting Reports',
  description: 'List generated bulk reports for a YouTube Reporting API job.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    onBehalfOfContentOwner: Property.ShortText({ displayName: 'On Behalf Of Content Owner', required: false }),
    createdAfter: Property.ShortText({ displayName: 'Created After', description: 'RFC3339 UTC timestamp, for example 2026-07-01T00:00:00Z.', required: false }),
    startTimeAtOrAfter: Property.ShortText({ displayName: 'Start Time At Or After', description: 'RFC3339 UTC timestamp for report data start.', required: false }),
    startTimeBefore: Property.ShortText({ displayName: 'Start Time Before', description: 'RFC3339 UTC timestamp for report data start.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      jobId: string; onBehalfOfContentOwner?: string; createdAfter?: string; startTimeAtOrAfter?: string; startTimeBefore?: string; pageSize?: number; pageToken?: string
    }
    return youtubeReportingRequest(accessToken(context.auth), `/jobs/${encodeURIComponent(props.jobId)}/reports`, cleanObject({
      onBehalfOfContentOwner: props.onBehalfOfContentOwner,
      createdAfter: props.createdAfter,
      startTimeAtOrAfter: props.startTimeAtOrAfter,
      startTimeBefore: props.startTimeBefore,
      pageSize: props.pageSize,
      pageToken: props.pageToken,
    }))
  },
})

const getReportingReportAction = createAction({
  name: 'get_reporting_report',
  displayName: 'Get Reporting Report',
  description: 'Get metadata and download URL for a specific YouTube Reporting API report.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    reportId: Property.ShortText({ displayName: 'Report ID', required: true }),
    onBehalfOfContentOwner: Property.ShortText({ displayName: 'On Behalf Of Content Owner', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { jobId: string; reportId: string; onBehalfOfContentOwner?: string }
    return youtubeReportingRequest(
      accessToken(context.auth),
      `/jobs/${encodeURIComponent(props.jobId)}/reports/${encodeURIComponent(props.reportId)}`,
      cleanObject({ onBehalfOfContentOwner: props.onBehalfOfContentOwner }),
    )
  },
})

const downloadReportingReportAction = createAction({
  name: 'download_reporting_report',
  displayName: 'Download Reporting Report',
  description: 'Fetch a generated YouTube Reporting API report by job/report ID, then download its Reporting media body as text.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    reportId: Property.ShortText({ displayName: 'Report ID', required: true }),
    onBehalfOfContentOwner: Property.ShortText({ displayName: 'On Behalf Of Content Owner', required: false }),
    maxBytes: Property.Number({
      displayName: 'Max Bytes',
      description: 'Maximum report body size to read as text. Default is 10 MiB.',
      required: false,
      defaultValue: REPORTING_DOWNLOAD_MAX_BYTES,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      jobId: string
      reportId: string
      onBehalfOfContentOwner?: string
      maxBytes?: number
    }
    const metadata = await youtubeReportingRequest(
      accessToken(context.auth),
      `/jobs/${encodeURIComponent(props.jobId)}/reports/${encodeURIComponent(props.reportId)}`,
      cleanObject({ onBehalfOfContentOwner: props.onBehalfOfContentOwner }),
    ) as { downloadUrl?: string }
    if (!metadata.downloadUrl) throw new Error('YouTube Reporting report metadata did not include a downloadUrl.')
    const maxBytes = Math.max(1, Math.min(props.maxBytes ?? REPORTING_DOWNLOAD_MAX_BYTES, REPORTING_DOWNLOAD_MAX_BYTES))
    const response = await fetch(reportingDownloadUrl(metadata.downloadUrl), {
      method: 'GET',
      redirect: 'error',
      headers: { Authorization: `Bearer ${accessToken(context.auth)}` },
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`YouTube Reporting download error (${response.status}): ${error}`)
    }
    return {
      contentType: response.headers.get('content-type'),
      contentLength: response.headers.get('content-length'),
      contentDisposition: response.headers.get('content-disposition'),
      maxBytes,
      report: metadata,
      body: await readTextWithLimit(response, maxBytes),
    }
  },
})

const newVideoTrigger = createTrigger({
  name: 'new_video',
  displayName: 'New Video',
  description: 'Triggers when a new video is uploaded to your YouTube channel',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    kind: 'youtube#playlistItem',
    id: 'abc123',
    snippet: {
      publishedAt: '2024-06-01T10:00:00Z',
      title: 'My New Video',
      description: 'Video description',
      resourceId: { kind: 'youtube#video', videoId: 'xyz789' },
      playlistId: 'UUxxxxx',
    },
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(_context) { /* no cleanup needed */ },
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const accessToken = (context.auth as unknown as { access_token: string }).access_token

    // Get uploads playlist ID
    const channelParams = new URLSearchParams()
    channelParams.set('part', 'contentDetails')
    channelParams.set('mine', 'true')
    const channelData = await youtubeRequest(accessToken, `/channels?${channelParams}`) as {
      items?: Array<{ contentDetails: { relatedPlaylists: { uploads: string } } }>
    }

    const uploadsPlaylistId = channelData.items?.[0]?.contentDetails?.relatedPlaylists?.uploads
    if (!uploadsPlaylistId) {
      await context.store.put('lastPoll', new Date().toISOString())
      return []
    }

    const params = new URLSearchParams()
    params.set('part', 'snippet,contentDetails')
    params.set('playlistId', uploadsPlaylistId)
    params.set('maxResults', '50')
    const data = await youtubeRequest(accessToken, `/playlistItems?${params}`) as {
      items?: Array<{ snippet: { publishedAt: string } }>
    }

    await context.store.put('lastPoll', new Date().toISOString())

    const items = data.items ?? []
    if (!lastPoll) return items

    return items.filter((item) => {
      return item.snippet?.publishedAt && item.snippet.publishedAt > lastPoll
    })
  },
})

const newCommentTrigger = createTrigger({
  name: 'new_comment',
  displayName: 'New Comment',
  description: 'Triggers when a new top-level comment appears on a specific YouTube video.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
  },
  sampleData: {
    kind: 'youtube#commentThread',
    id: 'commentThreadId',
    snippet: {
      videoId: 'videoId',
      topLevelComment: {
        id: 'commentId',
        snippet: {
          textDisplay: 'Great video',
          textOriginal: 'Great video',
          publishedAt: '2024-06-01T10:00:00Z',
        },
      },
    },
  },
  async onEnable(context) {
    await context.store.put('lastCommentPoll', new Date().toISOString())
  },
  async onDisable(_context) { /* no cleanup needed */ },
  async run(context) {
    const lastPoll = (await context.store.get('lastCommentPoll')) as string | null
    const { videoId } = context.propsValue as unknown as { videoId: string }
    const params = new URLSearchParams()
    params.set('part', 'snippet,replies')
    params.set('videoId', videoId)
    params.set('maxResults', '50')
    params.set('order', 'time')
    const data = await youtubeRequest(accessToken(context.auth), `/commentThreads?${params}`) as {
      items?: Array<{ snippet?: { topLevelComment?: { snippet?: { publishedAt?: string } } } }>
    }
    await context.store.put('lastCommentPoll', new Date().toISOString())
    const items = data.items ?? []
    if (!lastPoll) return items
    return items.filter((item) => {
      const publishedAt = item.snippet?.topLevelComment?.snippet?.publishedAt
      return publishedAt && publishedAt > lastPoll
    })
  },
})

const analyticsReportChangedTrigger = createTrigger({
  name: 'analytics_report_changed',
  displayName: 'Analytics Report Changed',
  description: 'Triggers when the result of a YouTube Analytics report query changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    ids: Property.ShortText({ displayName: 'IDs', required: true, defaultValue: 'channel==MINE' }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    metrics: Property.LongText({ displayName: 'Metrics', required: true }),
    dimensions: Property.ShortText({ displayName: 'Dimensions', required: false }),
    filters: Property.LongText({ displayName: 'Filters', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false }),
  },
  sampleData: {
    kind: 'youtubeAnalytics#resultTable',
    columnHeaders: [
      { name: 'day', columnType: 'DIMENSION', dataType: 'STRING' },
      { name: 'views', columnType: 'METRIC', dataType: 'INTEGER' },
    ],
    rows: [['2026-07-01', 1234]],
  },
  async onEnable(context) {
    const props = context.propsValue as unknown as {
      ids: string; startDate: string; endDate: string; metrics: string; dimensions?: string; filters?: string; sort?: string; maxResults?: number
    }
    const report = await youtubeAnalyticsRequest(accessToken(context.auth), '/reports', cleanObject({
      ids: props.ids,
      startDate: props.startDate,
      endDate: props.endDate,
      metrics: props.metrics,
      dimensions: props.dimensions,
      filters: props.filters,
      sort: props.sort,
      maxResults: props.maxResults,
    }))
    await context.store.put('analyticsReportSnapshot', JSON.stringify(report))
  },
  async onDisable(_context) { /* no cleanup needed */ },
  async run(context) {
    const props = context.propsValue as unknown as {
      ids: string; startDate: string; endDate: string; metrics: string; dimensions?: string; filters?: string; sort?: string; maxResults?: number
    }
    const report = await youtubeAnalyticsRequest(accessToken(context.auth), '/reports', cleanObject({
      ids: props.ids,
      startDate: props.startDate,
      endDate: props.endDate,
      metrics: props.metrics,
      dimensions: props.dimensions,
      filters: props.filters,
      sort: props.sort,
      maxResults: props.maxResults,
    }))
    const next = JSON.stringify(report)
    const previous = (await context.store.get('analyticsReportSnapshot')) as string | null
    await context.store.put('analyticsReportSnapshot', next)
    return previous && previous !== next ? [report] : []
  },
})

const newReportingReportTrigger = createTrigger({
  name: 'new_reporting_report',
  displayName: 'New Reporting Report',
  description: 'Triggers when a new generated YouTube Reporting API report appears for a reporting job.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    onBehalfOfContentOwner: Property.ShortText({ displayName: 'On Behalf Of Content Owner', required: false }),
  },
  sampleData: {
    id: 'report_123',
    jobId: 'job_123',
    startTime: '2026-06-30T00:00:00Z',
    endTime: '2026-07-01T00:00:00Z',
    createTime: '2026-07-01T04:00:00Z',
    downloadUrl: 'https://youtubereporting.googleapis.com/v1/media/report_123?alt=media',
  },
  async onEnable(context) {
    const props = context.propsValue as unknown as { jobId: string; onBehalfOfContentOwner?: string }
    const reports = await listAllReportingReports(accessToken(context.auth), props.jobId, {
      onBehalfOfContentOwner: props.onBehalfOfContentOwner,
    })
    await context.store.put('reportingReportState', JSON.stringify({
      ids: reports.map((report) => report.id).filter(Boolean),
      lastCreateTime: latestReportCreateTime(reports, new Date().toISOString()),
    }))
  },
  async onDisable(_context) { /* no cleanup needed */ },
  async run(context) {
    const props = context.propsValue as unknown as { jobId: string; onBehalfOfContentOwner?: string }
    const previousState = JSON.parse(((await context.store.get('reportingReportState')) as string | null) ?? '{}') as {
      ids?: string[]
      lastCreateTime?: string
    }
    const previous = new Set(previousState.ids ?? [])
    const reports = await listAllReportingReports(accessToken(context.auth), props.jobId, {
      onBehalfOfContentOwner: props.onBehalfOfContentOwner,
      createdAfter: previousState.lastCreateTime,
    })
    const nextIds = reports.map((report) => report.id).filter((id): id is string => Boolean(id))
    await context.store.put('reportingReportState', JSON.stringify({
      ids: Array.from(new Set([...Array.from(previous), ...nextIds])),
      lastCreateTime: latestReportCreateTime(reports, previousState.lastCreateTime ?? new Date().toISOString()),
    }))
    return reports.filter((report) => report.id && !previous.has(report.id))
  },
})

export const youtube = createPiece({
  displayName: 'YouTube',
  description: 'Video sharing and streaming platform — manage videos, playlists, channels, analytics, and reporting',
  logoUrl: 'https://weavz.io/integrations/youtube.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING, PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Google/YouTube account',
    required: true,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: [
      'https://www.googleapis.com/auth/youtube',
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.readonly',
      'https://www.googleapis.com/auth/youtube.force-ssl',
      'https://www.googleapis.com/auth/yt-analytics.readonly',
      'https://www.googleapis.com/auth/yt-analytics-monetary.readonly',
      'https://www.googleapis.com/auth/youtubepartner',
    ],
    prompt: 'consent',
    extra: { access_type: 'offline' },
  }),
  actions: [
    searchVideosAction,
    getVideoAction,
    updateVideoAction,
    deleteVideoAction,
    uploadVideoAction,
    setThumbnailAction,
    listVideoCategoriesAction,
    getVideoRatingAction,
    rateVideoAction,
    listAbuseReportReasonsAction,
    reportVideoAbuseAction,
    listPlaylistsAction,
    createPlaylistAction,
    updatePlaylistAction,
    deletePlaylistAction,
    addToPlaylistAction,
    listPlaylistItemsAction,
    updatePlaylistItemAction,
    deletePlaylistItemAction,
    listChannelVideosAction,
    listCommentThreadsAction,
    listCommentRepliesAction,
    createTopLevelCommentAction,
    replyToCommentAction,
    updateCommentAction,
    setCommentModerationStatusAction,
    deleteCommentAction,
    listCaptionsAction,
    insertCaptionAction,
    updateCaptionAction,
    downloadCaptionAction,
    deleteCaptionAction,
    queryAnalyticsReportAction,
    getChannelAnalyticsSummaryAction,
    getVideoAnalyticsAction,
    getAnalyticsByCountryAction,
    getAnalyticsByTrafficSourceAction,
    getSubscriberAnalyticsAction,
    getRevenueAnalyticsAction,
    listAnalyticsGroupsAction,
    createAnalyticsGroupAction,
    updateAnalyticsGroupAction,
    deleteAnalyticsGroupAction,
    listAnalyticsGroupItemsAction,
    addAnalyticsGroupItemAction,
    deleteAnalyticsGroupItemAction,
    listReportingReportTypesAction,
    createReportingJobAction,
    listReportingJobsAction,
    getReportingJobAction,
    deleteReportingJobAction,
    listReportingReportsAction,
    getReportingReportAction,
    downloadReportingReportAction,
    customApiCallAction,
  ],
  triggers: [newVideoTrigger, newCommentTrigger, analyticsReportChangedTrigger, newReportingReportTrigger],
})
