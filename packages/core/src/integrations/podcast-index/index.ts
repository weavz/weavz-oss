import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.podcastindex.org/api/1.0'

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function appendQuery(path: string, values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(values))) params.set(key, String(value))
  const text = params.toString()
  return text ? `${path}?${text}` : path
}

async function sha1Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest('SHA-1', bytes)
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function podcastIndexRequest(auth: unknown, path: string): Promise<unknown> {
  const { apiKey, apiSecret } = auth as { apiKey: string; apiSecret: string }
  const timestamp = Math.floor(Date.now() / 1000).toString()
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: {
      'X-Auth-Key': apiKey,
      'X-Auth-Date': timestamp,
      Authorization: await sha1Hex(`${apiKey}${apiSecret}${timestamp}`),
      'User-Agent': 'Weavz Podcast Index Integration',
    },
  })
  if (!response.ok) throw new Error(`Podcast Index API error (${response.status}): ${await response.text()}`)
  return response.json()
}

const searchPodcastsAction = createAction({
  name: 'search_podcasts',
  displayName: 'Search Podcasts',
  description: 'Search Podcast Index feeds by term.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    max: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 20 }),
    clean: Property.Checkbox({ displayName: 'Clean Results', required: false, defaultValue: true }),
    fulltext: Property.Checkbox({ displayName: 'Full Text Search', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { query: string; max?: number; clean?: boolean; fulltext?: boolean }
    return podcastIndexRequest(context.auth, appendQuery('/search/byterm', { q: props.query, max: props.max, clean: props.clean, fulltext: props.fulltext }))
  },
})

const getPodcastByFeedIdAction = createAction({
  name: 'get_podcast_by_feed_id',
  displayName: 'Get Podcast By Feed ID',
  description: 'Get a Podcast Index feed by numeric feed ID.',
  requireAuth: true,
  props: { feedId: Property.Number({ displayName: 'Feed ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { feedId: number }
    return podcastIndexRequest(context.auth, appendQuery('/podcasts/byfeedid', { id: props.feedId }))
  },
})

const getPodcastByUrlAction = createAction({
  name: 'get_podcast_by_url',
  displayName: 'Get Podcast By Feed URL',
  description: 'Get a Podcast Index feed by RSS feed URL.',
  requireAuth: true,
  props: { feedUrl: Property.ShortText({ displayName: 'Feed URL', required: true }) },
  async run(context) {
    const props = context.propsValue as { feedUrl: string }
    return podcastIndexRequest(context.auth, appendQuery('/podcasts/byfeedurl', { url: props.feedUrl }))
  },
})

const listEpisodesByFeedAction = createAction({
  name: 'list_episodes_by_feed',
  displayName: 'List Episodes By Feed',
  description: 'List recent Podcast Index episodes for a feed.',
  requireAuth: true,
  props: {
    feedId: Property.Number({ displayName: 'Feed ID', required: true }),
    max: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 20 }),
    since: Property.Number({ displayName: 'Since Unix Timestamp', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { feedId: number; max?: number; since?: number }
    return podcastIndexRequest(context.auth, appendQuery('/episodes/byfeedid', { id: props.feedId, max: props.max, since: props.since }))
  },
})

const getEpisodeByIdAction = createAction({
  name: 'get_episode_by_id',
  displayName: 'Get Episode By ID',
  description: 'Get a Podcast Index episode by numeric episode ID.',
  requireAuth: true,
  props: { episodeId: Property.Number({ displayName: 'Episode ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { episodeId: number }
    return podcastIndexRequest(context.auth, appendQuery('/episodes/byid', { id: props.episodeId }))
  },
})

const trendingPodcastsAction = createAction({
  name: 'trending_podcasts',
  displayName: 'Trending Podcasts',
  description: 'List trending podcasts from Podcast Index.',
  requireAuth: true,
  props: { max: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 20 }), since: Property.Number({ displayName: 'Since Unix Timestamp', required: false }) },
  async run(context) {
    const props = context.propsValue as { max?: number; since?: number }
    return podcastIndexRequest(context.auth, appendQuery('/podcasts/trending', props as unknown as JsonObject))
  },
})

const valueByFeedAction = createAction({
  name: 'get_value_by_feed',
  displayName: 'Get Value By Feed',
  description: 'Get Podcasting 2.0 value block information for a feed.',
  requireAuth: true,
  props: { feedId: Property.Number({ displayName: 'Feed ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { feedId: number }
    return podcastIndexRequest(context.auth, appendQuery('/value/byfeedid', { id: props.feedId }))
  },
})

export const podcastIndex = createPiece({
  displayName: 'Podcast Index',
  description: 'Open podcast directory search, feed lookup, episode lookup, trending feeds, and Podcasting 2.0 metadata.',
  logoUrl: 'https://weavz.io/integrations/podcast-index.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Podcast Index API Credentials',
    description: 'API key and secret from PodcastIndex.org.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', required: true }),
    },
  }),
  actions: [searchPodcastsAction, getPodcastByFeedIdAction, getPodcastByUrlAction, listEpisodesByFeedAction, getEpisodeByIdAction, trendingPodcastsAction, valueByFeedAction],
  triggers: [],
})
