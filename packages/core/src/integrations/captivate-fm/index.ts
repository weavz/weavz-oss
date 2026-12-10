import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type CaptivateAuth = { userId: string; apiToken: string; baseUrl?: string }

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function baseUrl(auth: CaptivateAuth): string {
  return normalizePublicHttpsServiceUrl(auth.baseUrl, 'Captivate API Base URL', 'https://api.captivate.fm')
}

function query(values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(values))) params.set(key, String(value))
  const text = params.toString()
  return text ? `?${text}` : ''
}

async function captivateRequest(authValue: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const auth = authValue as CaptivateAuth
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.apiToken}`,
      'X-User-ID': auth.userId,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(clean(body)) } : {}),
  })
  if (!response.ok) throw new Error(`Captivate API error (${response.status}): ${await response.text()}`)
  if (response.status === 204) return { success: true }
  const text = await response.text()
  return text ? JSON.parse(text) : { success: true }
}

const showId = Property.ShortText({ displayName: 'Show ID', required: true })
const episodeId = Property.ShortText({ displayName: 'Episode ID', required: true })

const listShowsAction = createAction({
  name: 'list_shows',
  displayName: 'List Shows',
  description: 'List Captivate shows for the authenticated user.',
  requireAuth: true,
  props: {},
  async run(context) {
    return captivateRequest(context.auth, '/shows')
  },
})

const getShowAction = createAction({
  name: 'get_show',
  displayName: 'Get Show',
  description: 'Get Captivate show details.',
  requireAuth: true,
  props: { showId },
  async run(context) {
    const props = context.propsValue as { showId: string }
    return captivateRequest(context.auth, `/shows/${encodeURIComponent(props.showId)}`)
  },
})

const listEpisodesAction = createAction({
  name: 'list_episodes',
  displayName: 'List Episodes',
  description: 'List Captivate episodes for a show.',
  requireAuth: true,
  props: { showId, page: Property.Number({ displayName: 'Page', required: false }), perPage: Property.Number({ displayName: 'Per Page', required: false }), status: Property.ShortText({ displayName: 'Status', required: false }) },
  async run(context) {
    const props = context.propsValue as { showId: string; page?: number; perPage?: number; status?: string }
    return captivateRequest(context.auth, `/shows/${encodeURIComponent(props.showId)}/episodes${query({ page: props.page, per_page: props.perPage, status: props.status })}`)
  },
})

const getEpisodeAction = createAction({
  name: 'get_episode',
  displayName: 'Get Episode',
  description: 'Get Captivate episode details.',
  requireAuth: true,
  props: { showId, episodeId },
  async run(context) {
    const props = context.propsValue as { showId: string; episodeId: string }
    return captivateRequest(context.auth, `/shows/${encodeURIComponent(props.showId)}/episodes/${encodeURIComponent(props.episodeId)}`)
  },
})

const createEpisodeAction = createAction({
  name: 'create_episode',
  displayName: 'Create Episode',
  description: 'Create a Captivate episode draft or scheduled/published episode.',
  requireAuth: true,
  props: {
    showId,
    title: Property.ShortText({ displayName: 'Title', required: true }),
    summary: Property.LongText({ displayName: 'Summary', required: false }),
    audioUrl: Property.ShortText({ displayName: 'Audio URL', required: false }),
    publishAt: Property.ShortText({ displayName: 'Publish At', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    seasonNumber: Property.Number({ displayName: 'Season Number', required: false }),
    episodeNumber: Property.Number({ displayName: 'Episode Number', required: false }),
    extraFields: Property.Json({ displayName: 'Extra Episode Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { showId: string; title: string; summary?: string; audioUrl?: string; publishAt?: string; status?: string; seasonNumber?: number; episodeNumber?: number; extraFields?: JsonObject }
    return captivateRequest(context.auth, `/shows/${encodeURIComponent(props.showId)}/episodes`, 'POST', {
      ...(props.extraFields || {}),
      title: props.title,
      summary: props.summary,
      audio_url: props.audioUrl,
      publish_at: props.publishAt,
      status: props.status,
      season_number: props.seasonNumber,
      episode_number: props.episodeNumber,
    })
  },
})

const updateEpisodeAction = createAction({
  name: 'update_episode',
  displayName: 'Update Episode',
  description: 'Update Captivate episode metadata or status.',
  requireAuth: true,
  props: {
    showId,
    episodeId,
    title: Property.ShortText({ displayName: 'Title', required: false }),
    summary: Property.LongText({ displayName: 'Summary', required: false }),
    publishAt: Property.ShortText({ displayName: 'Publish At', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    extraFields: Property.Json({ displayName: 'Extra Episode Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { showId: string; episodeId: string; title?: string; summary?: string; publishAt?: string; status?: string; extraFields?: JsonObject }
    return captivateRequest(context.auth, `/shows/${encodeURIComponent(props.showId)}/episodes/${encodeURIComponent(props.episodeId)}`, 'PATCH', {
      ...(props.extraFields || {}),
      title: props.title,
      summary: props.summary,
      publish_at: props.publishAt,
      status: props.status,
    })
  },
})

const deleteEpisodeAction = createAction({
  name: 'delete_episode',
  displayName: 'Delete Episode',
  description: 'Delete a Captivate episode by exact ID.',
  requireAuth: true,
  props: { showId, episodeId },
  async run(context) {
    const props = context.propsValue as { showId: string; episodeId: string }
    return captivateRequest(context.auth, `/shows/${encodeURIComponent(props.showId)}/episodes/${encodeURIComponent(props.episodeId)}`, 'DELETE')
  },
})

const captivateWebhookTrigger = createTrigger({
  name: 'show_webhook_event',
  displayName: 'Show Webhook Event',
  description: 'Receive Captivate show or episode events after configuring this webhook URL in Captivate or a connected workflow.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: { eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }) },
  sampleData: { event: 'episode.published', show_id: 'show-id', episode_id: 'episode-id' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as { eventType?: string }
    const payload = context.payload.body as JsonObject
    if (props.eventType && String(payload.event ?? payload.type ?? '') !== props.eventType) return []
    return [payload]
  },
})

export const captivateFm = createPiece({
  displayName: 'Captivate',
  description: 'Podcast hosting API for Captivate shows, episodes, publishing status, scheduling, and event intake.',
  logoUrl: 'https://weavz.io/integrations/captivate-fm.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Captivate API Credentials',
    description: 'Captivate user ID and API token from account API settings.',
    required: true,
    props: {
      userId: Property.ShortText({ displayName: 'User ID', required: true }),
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
      baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false }),
    },
  }),
  actions: [listShowsAction, getShowAction, listEpisodesAction, getEpisodeAction, createEpisodeAction, updateEpisodeAction, deleteEpisodeAction],
  triggers: [captivateWebhookTrigger],
})
