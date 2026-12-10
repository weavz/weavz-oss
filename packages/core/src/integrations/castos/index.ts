import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type CastosAuth = { apiToken: string; baseUrl?: string }

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function baseUrl(auth: CastosAuth): string {
  return normalizePublicHttpsServiceUrl(auth.baseUrl, 'Castos API Base URL', 'https://app.castos.com/api/v2')
}

function query(values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(values))) params.set(key, String(value))
  const text = params.toString()
  return text ? `?${text}` : ''
}

async function castosRequest(authValue: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const auth = authValue as CastosAuth
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.apiToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(clean(body)) } : {}),
  })
  if (!response.ok) throw new Error(`Castos API error (${response.status}): ${await response.text()}`)
  if (response.status === 204) return { success: true }
  const text = await response.text()
  return text ? JSON.parse(text) : { success: true }
}

const podcastId = Property.ShortText({ displayName: 'Podcast ID', required: true })
const episodeId = Property.ShortText({ displayName: 'Episode ID', required: true })

const listPodcastsAction = createAction({
  name: 'list_podcasts',
  displayName: 'List Podcasts',
  description: 'List podcasts in the Castos account.',
  requireAuth: true,
  props: { page: Property.Number({ displayName: 'Page', required: false }), perPage: Property.Number({ displayName: 'Per Page', required: false }) },
  async run(context) {
    return castosRequest(context.auth, `/podcasts${query(context.propsValue as unknown as JsonObject)}`)
  },
})

const getPodcastAction = createAction({
  name: 'get_podcast',
  displayName: 'Get Podcast',
  description: 'Get a Castos podcast by ID.',
  requireAuth: true,
  props: { podcastId },
  async run(context) {
    const props = context.propsValue as { podcastId: string }
    return castosRequest(context.auth, `/podcasts/${encodeURIComponent(props.podcastId)}`)
  },
})

const listEpisodesAction = createAction({
  name: 'list_episodes',
  displayName: 'List Episodes',
  description: 'List Castos episodes for a podcast.',
  requireAuth: true,
  props: { podcastId, page: Property.Number({ displayName: 'Page', required: false }), perPage: Property.Number({ displayName: 'Per Page', required: false }), status: Property.ShortText({ displayName: 'Status', required: false }) },
  async run(context) {
    const props = context.propsValue as { podcastId: string; page?: number; perPage?: number; status?: string }
    return castosRequest(context.auth, `/podcasts/${encodeURIComponent(props.podcastId)}/episodes${query({ page: props.page, per_page: props.perPage, status: props.status })}`)
  },
})

const getEpisodeAction = createAction({
  name: 'get_episode',
  displayName: 'Get Episode',
  description: 'Get a Castos episode by ID.',
  requireAuth: true,
  props: { episodeId },
  async run(context) {
    const props = context.propsValue as { episodeId: string }
    return castosRequest(context.auth, `/episodes/${encodeURIComponent(props.episodeId)}`)
  },
})

const createEpisodeAction = createAction({
  name: 'create_episode',
  displayName: 'Create Episode',
  description: 'Create a Castos episode with the documented episode payload.',
  requireAuth: true,
  props: {
    podcastId,
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    audioUrl: Property.ShortText({ displayName: 'Audio URL', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'Draft/published status accepted by Castos.', required: false }),
    publishedAt: Property.ShortText({ displayName: 'Published At', required: false }),
    extraFields: Property.Json({ displayName: 'Extra Episode Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { podcastId: string; title: string; description?: string; audioUrl?: string; status?: string; publishedAt?: string; extraFields?: JsonObject }
    return castosRequest(context.auth, `/podcasts/${encodeURIComponent(props.podcastId)}/episodes`, 'POST', {
      ...(props.extraFields || {}),
      title: props.title,
      description: props.description,
      audio_url: props.audioUrl,
      status: props.status,
      published_at: props.publishedAt,
    })
  },
})

const updateEpisodeAction = createAction({
  name: 'update_episode',
  displayName: 'Update Episode',
  description: 'Update a Castos episode.',
  requireAuth: true,
  props: {
    episodeId,
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    publishedAt: Property.ShortText({ displayName: 'Published At', required: false }),
    extraFields: Property.Json({ displayName: 'Extra Episode Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { episodeId: string; title?: string; description?: string; status?: string; publishedAt?: string; extraFields?: JsonObject }
    return castosRequest(context.auth, `/episodes/${encodeURIComponent(props.episodeId)}`, 'PATCH', {
      ...(props.extraFields || {}),
      title: props.title,
      description: props.description,
      status: props.status,
      published_at: props.publishedAt,
    })
  },
})

const deleteEpisodeAction = createAction({
  name: 'delete_episode',
  displayName: 'Delete Episode',
  description: 'Delete a Castos episode by exact ID.',
  requireAuth: true,
  props: { episodeId },
  async run(context) {
    const props = context.propsValue as { episodeId: string }
    return castosRequest(context.auth, `/episodes/${encodeURIComponent(props.episodeId)}`, 'DELETE')
  },
})

const castosWebhookTrigger = createTrigger({
  name: 'podcast_webhook_event',
  displayName: 'Podcast Webhook Event',
  description: 'Receive Castos webhook payloads after configuring this webhook URL in Castos or an automation rule.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: { eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }) },
  sampleData: { event: 'episode.published', episode: { id: 'episode-id' } },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as { eventType?: string }
    const payload = context.payload.body as JsonObject
    if (props.eventType && String(payload.event ?? payload.type ?? '') !== props.eventType) return []
    return [payload]
  },
})

export const castos = createPiece({
  displayName: 'Castos',
  description: 'Podcast hosting API for podcasts, episodes, publishing metadata, and webhook event intake.',
  logoUrl: 'https://weavz.io/integrations/castos.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Castos API Token',
    description: 'Castos REST API token. Override the base URL only if Castos changes the documented API host for your account.',
    required: true,
    props: {
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
      baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false }),
    },
  }),
  actions: [listPodcastsAction, getPodcastAction, listEpisodesAction, getEpisodeAction, createEpisodeAction, updateEpisodeAction, deleteEpisodeAction],
  triggers: [castosWebhookTrigger],
})
