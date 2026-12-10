import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.vidyard.com/dashboard/v1'

type JsonObject = Record<string, unknown>

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    body[key] = value
  }
  return body
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `${path}${path.includes('?') ? '&' : '?'}${query}` : path
}

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value))
}

async function readResponse(response: Response): Promise<any> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function vidyardRequest(token: string, path: string, method = 'GET', body?: JsonObject, queryParams?: JsonObject) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  }
  let requestBody: BodyInit | undefined
  if (body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    requestBody = JSON.stringify(body)
  }
  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    method,
    headers,
    ...(requestBody !== undefined ? { body: requestBody } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Vidyard API error (${response.status}): ${payload?.error ?? payload?.message ?? payload?.body ?? JSON.stringify(payload)}`)
  return payload
}

const listVideosAction = createAction({
  name: 'list_videos',
  displayName: 'List Videos',
  description: 'List videos in your Vidyard account with search and pagination.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Search by video/player name and associated tags.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    orderBy: Property.ShortText({ displayName: 'Order By', required: false }),
    direction: Property.StaticDropdown({
      displayName: 'Direction',
      required: false,
      defaultValue: 'desc',
      options: { options: [
        { label: 'Ascending', value: 'asc' },
        { label: 'Descending', value: 'desc' },
      ] },
    }),
  },
  async run(context) {
    const props = context.propsValue as { query?: string; page?: number; perPage?: number; orderBy?: string; direction?: string }
    return vidyardRequest(context.auth as unknown as string, '/videos', 'GET', undefined, {
      query: props.query,
      page: props.page ?? 1,
      per_page: props.perPage ?? 25,
      order_by: props.orderBy,
      direction: props.direction,
    })
  },
})

const getVideoAction = createAction({
  name: 'get_video',
  displayName: 'Get Video',
  description: 'Get details for one Vidyard video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { videoId: string }
    return vidyardRequest(context.auth as unknown as string, `/videos/${encodeSegment(props.videoId)}`)
  },
})

const createVideoAction = createAction({
  name: 'create_video',
  displayName: 'Create Video',
  description: 'Create a Vidyard video by importing a remote media URL. Use only approved media URLs for sensitive content.',
  requireAuth: true,
  props: {
    uploadUrl: Property.LongText({ displayName: 'Upload URL', description: 'Remote video file URL for Vidyard to import.', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    notes: Property.LongText({ displayName: 'Internal Notes', description: 'Not shown to viewers.', required: false }),
    webhookUrl: Property.ShortText({ displayName: 'Processing Webhook URL', description: 'Optional Vidyard callback URL when upload processing finishes.', required: false }),
    sync: Property.Checkbox({ displayName: 'Sync To YouTube If Pushed', required: false, defaultValue: true }),
    tags: Property.Json({ displayName: 'Tags Attributes', description: 'Optional Vidyard tags_attributes array.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { uploadUrl: string; name?: string; description?: string; notes?: string; webhookUrl?: string; sync?: boolean; tags?: unknown }
    return vidyardRequest(context.auth as unknown as string, '/videos', 'POST', cleanObject({
      upload_url: props.uploadUrl,
      name: props.name,
      description: props.description,
      notes: props.notes,
      webhook_url: props.webhookUrl,
      sync: props.sync,
      tags_attributes: props.tags,
    }))
  },
})

const updateVideoMetadataAction = createAction({
  name: 'update_video_metadata',
  displayName: 'Update Video Metadata',
  description: 'Update Vidyard video metadata fields. Vidyard marks direct video update as deprecated in favor of player updates, but this remains useful for metadata maintenance.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    notes: Property.LongText({ displayName: 'Internal Notes', required: false }),
    sync: Property.Checkbox({ displayName: 'Sync To YouTube If Pushed', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { videoId: string; name?: string; description?: string; notes?: string; sync?: boolean }
    return vidyardRequest(context.auth as unknown as string, `/videos/${encodeSegment(props.videoId)}`, 'PATCH', cleanObject({
      name: props.name,
      description: props.description,
      notes: props.notes,
      sync: props.sync,
    }))
  },
})

const getVideoStatusAction = createAction({
  name: 'get_video_status',
  displayName: 'Get Video Status',
  description: 'Get Vidyard processing status and length for one video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    encodingStatus: Property.Checkbox({ displayName: 'Use Encoding Status Endpoint', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { videoId: string; encodingStatus?: boolean }
    return vidyardRequest(context.auth as unknown as string, `/videos/${encodeSegment(props.videoId)}/${props.encodingStatus ? 'encoding_status' : 'status'}`)
  },
})

const getAnalyticsAction = createAction({
  name: 'get_analytics',
  displayName: 'Get Analytics',
  description: 'Get aggregated viewing analytics for a Vidyard video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'Start date in YYYY-MM-DD format.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'End date in YYYY-MM-DD format.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { videoId: string; startDate?: string; endDate?: string }
    return vidyardRequest(context.auth as unknown as string, `/videos/${encodeSegment(props.videoId)}/summary`, 'GET', undefined, {
      start_date: props.startDate,
      end_date: props.endDate,
    })
  },
})

const listCaptionsAction = createAction({
  name: 'list_captions',
  displayName: 'List Captions',
  description: 'List captions for a Vidyard video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { videoId: string }
    return vidyardRequest(context.auth as unknown as string, `/videos/${encodeSegment(props.videoId)}/captions`)
  },
})

const createCaptionAction = createAction({
  name: 'create_caption',
  displayName: 'Create Caption',
  description: 'Add an SRT or VTT caption file to a Vidyard video from a URL.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    srtUrl: Property.LongText({ displayName: 'SRT URL', required: false }),
    vttUrl: Property.LongText({ displayName: 'VTT URL', required: false }),
    language: Property.ShortText({ displayName: 'Language', description: 'Locale code such as en or es-419.', required: false }),
    sourceLanguage: Property.ShortText({ displayName: 'Source Language', required: false }),
    isDefault: Property.Checkbox({ displayName: 'Default Caption', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { videoId: string; srtUrl?: string; vttUrl?: string; language?: string; sourceLanguage?: string; isDefault?: boolean }
    if (!props.srtUrl && !props.vttUrl) throw new Error('Provide either an SRT URL or VTT URL.')
    return vidyardRequest(context.auth as unknown as string, `/videos/${encodeSegment(props.videoId)}/captions`, 'POST', cleanObject({
      srt_url: props.srtUrl,
      vtt_url: props.vttUrl,
      language: props.language,
      source_language: props.sourceLanguage,
      is_default: props.isDefault,
      creator_type: 'Manual',
    }))
  },
})

const updateCaptionAction = createAction({
  name: 'update_caption',
  displayName: 'Update Caption',
  description: 'Update a Vidyard caption by caption ID.',
  requireAuth: true,
  props: {
    captionId: Property.ShortText({ displayName: 'Caption ID', required: true }),
    srtUrl: Property.LongText({ displayName: 'SRT URL', required: false }),
    vttUrl: Property.LongText({ displayName: 'VTT URL', required: false }),
    language: Property.ShortText({ displayName: 'Language', required: false }),
    isDefault: Property.Checkbox({ displayName: 'Default Caption', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { captionId: string; srtUrl?: string; vttUrl?: string; language?: string; isDefault?: boolean }
    return vidyardRequest(context.auth as unknown as string, `/captions/${encodeSegment(props.captionId)}`, 'PATCH', cleanObject({
      srt_url: props.srtUrl,
      vtt_url: props.vttUrl,
      language: props.language,
      is_default: props.isDefault,
    }))
  },
})

const listThumbnailsAction = createAction({
  name: 'list_thumbnails',
  displayName: 'List Thumbnails',
  description: 'List thumbnails for a Vidyard video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    selectedOnly: Property.Checkbox({ displayName: 'Selected Thumbnail Only', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { videoId: string; selectedOnly?: boolean }
    return vidyardRequest(context.auth as unknown as string, `/videos/${encodeSegment(props.videoId)}/${props.selectedOnly ? 'selected_thumbnail' : 'thumbnails'}`)
  },
})

const updateSelectedThumbnailAction = createAction({
  name: 'update_selected_thumbnail',
  displayName: 'Update Selected Thumbnail',
  description: 'Set a Vidyard video thumbnail from an existing thumbnail ID or a remote image URL.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    thumbnailId: Property.ShortText({ displayName: 'Thumbnail ID', required: false }),
    imageUrl: Property.LongText({ displayName: 'Image URL', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { videoId: string; thumbnailId?: string; imageUrl?: string }
    if (!props.thumbnailId && !props.imageUrl) throw new Error('Provide either Thumbnail ID or Image URL.')
    return vidyardRequest(context.auth as unknown as string, `/videos/${encodeSegment(props.videoId)}/selected_thumbnail`, 'PATCH', cleanObject({
      thumbnail_id: props.thumbnailId,
      url: props.imageUrl,
    }))
  },
})

const deleteVideoAction = createAction({
  name: 'delete_video',
  displayName: 'Delete Video',
  description: 'Delete one Vidyard video by exact ID. Requires a matching confirmation value.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    confirmVideoId: Property.ShortText({ displayName: 'Confirm Video ID', description: 'Must exactly match Video ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { videoId: string; confirmVideoId: string }
    if (props.videoId !== props.confirmVideoId) throw new Error('Confirm Video ID must exactly match Video ID.')
    return vidyardRequest(context.auth as unknown as string, `/videos/${encodeSegment(props.videoId)}`, 'DELETE')
  },
})

const videoChangedTrigger = createTrigger({
  name: 'video_changed',
  displayName: 'Video Changed',
  description: 'Polls Vidyard videos and emits videos created or updated since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
  },
  sampleData: {
    id: 2222,
    name: 'My Video',
    status: 'uploaded',
    updated_at: 1782036000,
    _dedupe_key: '2222:1782036000',
  },
  async onEnable(context) {
    await context.store.put('lastPollSeconds', Math.floor(Date.now() / 1000))
  },
  async onDisable(context) {
    await context.store.delete('lastPollSeconds')
  },
  async run(context) {
    const props = context.propsValue as { query?: string }
    const lastPoll = Number(await context.store.get('lastPollSeconds')) || Math.floor(Date.now() / 1000)
    const now = Math.floor(Date.now() / 1000)
    const result = await vidyardRequest(context.auth as unknown as string, '/videos', 'GET', undefined, {
      query: props.query,
      page: 1,
      per_page: 100,
      order_by: 'updated_at',
      direction: 'desc',
    })
    const videos = Array.isArray(result) ? result : Array.isArray(result?.videos) ? result.videos : []
    await context.store.put('lastPollSeconds', now)
    return videos
      .filter((video: JsonObject) => Number(video.updated_at ?? video.updatedAt ?? 0) > lastPoll)
      .map((video: JsonObject) => ({ ...video, _dedupe_key: `${video.id ?? video.uuid}:${video.updated_at ?? video.updatedAt ?? now}` }))
  },
})

const webhookInstructions = `## Setup Instructions

Create a Vidyard player webhook for the relevant organization and set the POST URL to the value below. Vidyard can also call a per-video processing webhook URL during uploads.

Webhook URL: \`{{webhookUrl}}\`
`

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receives Vidyard player, video, or upload webhook events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    instructions: Property.MarkDown({ value: webhookInstructions }),
  },
  sampleData: {
    event: 'player.updated',
    player: { id: 123, name: 'Demo Player' },
    video: { id: 2222, name: 'My Video' },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const vidyard = createPiece({
  displayName: 'Vidyard',
  description: 'Video hosting, personalization, and analytics platform',
  logoUrl: 'https://weavz.io/integrations/vidyard.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Vidyard Dashboard API token.',
    required: true,
  }),
  actions: [
    listVideosAction,
    getVideoAction,
    createVideoAction,
    updateVideoMetadataAction,
    getVideoStatusAction,
    getAnalyticsAction,
    listCaptionsAction,
    createCaptionAction,
    updateCaptionAction,
    listThumbnailsAction,
    updateSelectedThumbnailAction,
    deleteVideoAction,
  ],
  triggers: [videoChangedTrigger, webhookEventReceivedTrigger],
})
