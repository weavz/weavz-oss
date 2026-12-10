import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.simplecast.com'

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function query(values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(values))) params.set(key, String(value))
  const text = params.toString()
  return text ? `?${text}` : ''
}

async function simplecastRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth as string}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(clean(body)) } : {}),
  })
  if (!response.ok) throw new Error(`Simplecast API error (${response.status}): ${await response.text()}`)
  if (response.status === 204) return { success: true }
  const text = await response.text()
  return text ? JSON.parse(text) : { success: true }
}

const showId = Property.ShortText({ displayName: 'Show ID', required: true })
const episodeId = Property.ShortText({ displayName: 'Episode ID', required: true })

const listShowsAction = createAction({
  name: 'list_shows',
  displayName: 'List Shows',
  description: 'List Simplecast shows accessible to the API key.',
  requireAuth: true,
  props: { limit: Property.Number({ displayName: 'Limit', required: false }), offset: Property.Number({ displayName: 'Offset', required: false }) },
  async run(context) {
    return simplecastRequest(context.auth, `/podcasts${query(context.propsValue as unknown as JsonObject)}`)
  },
})

const getShowAction = createAction({
  name: 'get_show',
  displayName: 'Get Show',
  description: 'Get Simplecast show details.',
  requireAuth: true,
  props: { showId },
  async run(context) {
    const props = context.propsValue as { showId: string }
    return simplecastRequest(context.auth, `/podcasts/${encodeURIComponent(props.showId)}`)
  },
})

const listEpisodesAction = createAction({
  name: 'list_episodes',
  displayName: 'List Episodes',
  description: 'List Simplecast episodes for a show.',
  requireAuth: true,
  props: { showId, limit: Property.Number({ displayName: 'Limit', required: false }), offset: Property.Number({ displayName: 'Offset', required: false }), status: Property.ShortText({ displayName: 'Status', required: false }) },
  async run(context) {
    const props = context.propsValue as { showId: string; limit?: number; offset?: number; status?: string }
    return simplecastRequest(context.auth, `/podcasts/${encodeURIComponent(props.showId)}/episodes${query({ limit: props.limit, offset: props.offset, status: props.status })}`)
  },
})

const getEpisodeAction = createAction({
  name: 'get_episode',
  displayName: 'Get Episode',
  description: 'Get Simplecast episode details.',
  requireAuth: true,
  props: { episodeId },
  async run(context) {
    const props = context.propsValue as { episodeId: string }
    return simplecastRequest(context.auth, `/episodes/${encodeURIComponent(props.episodeId)}`)
  },
})

const createEpisodeAction = createAction({
  name: 'create_episode',
  displayName: 'Create Episode',
  description: 'Create a Simplecast episode draft or published episode.',
  requireAuth: true,
  props: {
    showId,
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    audioUrl: Property.ShortText({ displayName: 'Audio URL', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    publishedAt: Property.ShortText({ displayName: 'Published At', required: false }),
    extraFields: Property.Json({ displayName: 'Extra Episode Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { showId: string; title: string; description?: string; audioUrl?: string; status?: string; publishedAt?: string; extraFields?: JsonObject }
    return simplecastRequest(context.auth, `/podcasts/${encodeURIComponent(props.showId)}/episodes`, 'POST', {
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
  description: 'Update Simplecast episode metadata, media, or status.',
  requireAuth: true,
  props: {
    episodeId,
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    audioUrl: Property.ShortText({ displayName: 'Audio URL', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    publishedAt: Property.ShortText({ displayName: 'Published At', required: false }),
    extraFields: Property.Json({ displayName: 'Extra Episode Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { episodeId: string; title?: string; description?: string; audioUrl?: string; status?: string; publishedAt?: string; extraFields?: JsonObject }
    return simplecastRequest(context.auth, `/episodes/${encodeURIComponent(props.episodeId)}`, 'PATCH', {
      ...(props.extraFields || {}),
      title: props.title,
      description: props.description,
      audio_url: props.audioUrl,
      status: props.status,
      published_at: props.publishedAt,
    })
  },
})

const deleteEpisodeAction = createAction({
  name: 'delete_episode',
  displayName: 'Delete Episode',
  description: 'Delete a Simplecast episode by exact ID.',
  requireAuth: true,
  props: { episodeId },
  async run(context) {
    const props = context.propsValue as { episodeId: string }
    return simplecastRequest(context.auth, `/episodes/${encodeURIComponent(props.episodeId)}`, 'DELETE')
  },
})

const simplecastWebhookTrigger = createTrigger({
  name: 'podcast_webhook_event',
  displayName: 'Podcast Webhook Event',
  description: 'Receive Simplecast webhook payloads after configuring this webhook URL in Simplecast or a connected workflow.',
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

export const simplecast = createPiece({
  displayName: 'Simplecast',
  description: 'Podcast hosting API for shows, episodes, publishing metadata, analytics-ready catalog reads, and webhook event intake.',
  logoUrl: 'https://weavz.io/integrations/simplecast.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Simplecast API key used as a bearer token.',
    required: true,
  }),
  actions: [listShowsAction, getShowAction, listEpisodesAction, getEpisodeAction, createEpisodeAction, updateEpisodeAction, deleteEpisodeAction],
  triggers: [simplecastWebhookTrigger],
})
