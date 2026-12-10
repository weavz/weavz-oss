import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.rss.com/v4'

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function query(values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(values))) params.set(key, String(value))
  const text = params.toString()
  return text ? `?${text}` : ''
}

async function rssComRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'X-API-Key': auth as string,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(clean(body)) } : {}),
  })
  if (!response.ok) throw new Error(`RSS.com API error (${response.status}): ${await response.text()}`)
  if (response.status === 204) return { success: true }
  const text = await response.text()
  return text ? JSON.parse(text) : { success: true }
}

const showId = Property.ShortText({ displayName: 'Show ID', required: true })
const episodeId = Property.ShortText({ displayName: 'Episode ID', required: true })

const listShowsAction = createAction({
  name: 'list_shows',
  displayName: 'List Shows',
  description: 'List RSS.com shows accessible to the API key.',
  requireAuth: true,
  props: { page: Property.Number({ displayName: 'Page', required: false }), pageSize: Property.Number({ displayName: 'Page Size', required: false }) },
  async run(context) {
    return rssComRequest(context.auth, `/shows${query(context.propsValue as unknown as JsonObject)}`)
  },
})

const getShowAction = createAction({
  name: 'get_show',
  displayName: 'Get Show',
  description: 'Get RSS.com show details.',
  requireAuth: true,
  props: { showId },
  async run(context) {
    const props = context.propsValue as { showId: string }
    return rssComRequest(context.auth, `/shows/${encodeURIComponent(props.showId)}`)
  },
})

const listEpisodesAction = createAction({
  name: 'list_episodes',
  displayName: 'List Episodes',
  description: 'List RSS.com episodes for a show.',
  requireAuth: true,
  props: { showId, page: Property.Number({ displayName: 'Page', required: false }), pageSize: Property.Number({ displayName: 'Page Size', required: false }), status: Property.ShortText({ displayName: 'Status', required: false }) },
  async run(context) {
    const props = context.propsValue as { showId: string; page?: number; pageSize?: number; status?: string }
    return rssComRequest(context.auth, `/shows/${encodeURIComponent(props.showId)}/episodes${query({ page: props.page, pageSize: props.pageSize, status: props.status })}`)
  },
})

const getEpisodeAction = createAction({
  name: 'get_episode',
  displayName: 'Get Episode',
  description: 'Get RSS.com episode details.',
  requireAuth: true,
  props: { showId, episodeId },
  async run(context) {
    const props = context.propsValue as { showId: string; episodeId: string }
    return rssComRequest(context.auth, `/shows/${encodeURIComponent(props.showId)}/episodes/${encodeURIComponent(props.episodeId)}`)
  },
})

const createAssetUploadAction = createAction({
  name: 'create_asset_upload',
  displayName: 'Create Asset Upload',
  description: 'Create an RSS.com asset upload request for episode audio, image, or transcript workflows.',
  requireAuth: true,
  props: {
    fileName: Property.ShortText({ displayName: 'File Name', required: true }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: true }),
    fileSize: Property.Number({ displayName: 'File Size Bytes', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { fileName: string; contentType: string; fileSize?: number }
    return rssComRequest(context.auth, '/assets/uploads', 'POST', { fileName: props.fileName, contentType: props.contentType, fileSize: props.fileSize })
  },
})

const createEpisodeAction = createAction({
  name: 'create_episode',
  displayName: 'Create Episode',
  description: 'Create an RSS.com episode from uploaded assets and metadata.',
  requireAuth: true,
  props: {
    showId,
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    audioAssetId: Property.ShortText({ displayName: 'Audio Asset ID', required: false }),
    publishAt: Property.ShortText({ displayName: 'Publish At', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    extraFields: Property.Json({ displayName: 'Extra Episode Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { showId: string; title: string; description?: string; audioAssetId?: string; publishAt?: string; status?: string; extraFields?: JsonObject }
    return rssComRequest(context.auth, `/shows/${encodeURIComponent(props.showId)}/episodes`, 'POST', {
      ...(props.extraFields || {}),
      title: props.title,
      description: props.description,
      audioAssetId: props.audioAssetId,
      publishAt: props.publishAt,
      status: props.status,
    })
  },
})

const updateEpisodeAction = createAction({
  name: 'update_episode',
  displayName: 'Update Episode',
  description: 'Update RSS.com episode metadata, assets, scheduling, or publishing status.',
  requireAuth: true,
  props: {
    showId,
    episodeId,
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    publishAt: Property.ShortText({ displayName: 'Publish At', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    extraFields: Property.Json({ displayName: 'Extra Episode Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { showId: string; episodeId: string; title?: string; description?: string; publishAt?: string; status?: string; extraFields?: JsonObject }
    return rssComRequest(context.auth, `/shows/${encodeURIComponent(props.showId)}/episodes/${encodeURIComponent(props.episodeId)}`, 'PATCH', {
      ...(props.extraFields || {}),
      title: props.title,
      description: props.description,
      publishAt: props.publishAt,
      status: props.status,
    })
  },
})

const deleteEpisodeAction = createAction({
  name: 'delete_episode',
  displayName: 'Delete Episode',
  description: 'Delete an RSS.com episode by exact ID.',
  requireAuth: true,
  props: { showId, episodeId },
  async run(context) {
    const props = context.propsValue as { showId: string; episodeId: string }
    return rssComRequest(context.auth, `/shows/${encodeURIComponent(props.showId)}/episodes/${encodeURIComponent(props.episodeId)}`, 'DELETE')
  },
})

const rssComWebhookTrigger = createTrigger({
  name: 'podcast_webhook_event',
  displayName: 'Podcast Webhook Event',
  description: 'Receive RSS.com API workflow callbacks or webhook payloads after configuring this webhook URL.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: { eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }) },
  sampleData: { event: 'episode.published', showId: 'show-id', episodeId: 'episode-id' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as { eventType?: string }
    const payload = context.payload.body as JsonObject
    if (props.eventType && String(payload.event ?? payload.type ?? '') !== props.eventType) return []
    return [payload]
  },
})

export const rssCom = createPiece({
  displayName: 'RSS.com',
  description: 'Podcast hosting API for shows, episode asset uploads, publishing metadata, scheduling, and callback intake.',
  logoUrl: 'https://weavz.io/integrations/rss-com.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'RSS.com API key used in the X-API-Key header.',
    required: true,
  }),
  actions: [listShowsAction, getShowAction, listEpisodesAction, getEpisodeAction, createAssetUploadAction, createEpisodeAction, updateEpisodeAction, deleteEpisodeAction],
  triggers: [rssComWebhookTrigger],
})
