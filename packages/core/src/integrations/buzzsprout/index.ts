import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type BuzzsproutAuth = {
  apiToken: string
}

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://www.buzzsprout.com/api'
const USER_AGENT = 'Weavz/1.0 (https://weavz.io)'

// Official Buzzsprout API docs checked 2026-06-20:
// https://github.com/Buzzsprout/buzzsprout-api
// https://raw.githubusercontent.com/Buzzsprout/buzzsprout-api/master/sections/podcasts.md
// https://raw.githubusercontent.com/Buzzsprout/buzzsprout-api/master/sections/episodes.md
// API version: version one, JSON REST API. Base URL: https://www.buzzsprout.com/api/{podcast_id}.

const authMarkdown = `
## Buzzsprout API setup

Create an API token in your Buzzsprout account settings and paste it here.

Buzzsprout uses token-based HTTP authentication. This integration sends the token in the Authorization header as \`Token token=...\` and does not ask for OAuth client credentials.
`

export const buzzsproutAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiToken: PieceAuth.SecretText({
      displayName: 'API Token',
      description: 'Buzzsprout API token. Sent as Authorization: Token token=...',
      required: true,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await buzzsproutRequest(getAuth(auth), '/podcasts.json')
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Buzzsprout API token: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): BuzzsproutAuth {
  if (typeof auth === 'string') return { apiToken: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: BuzzsproutAuth }).props
    : auth as BuzzsproutAuth | undefined
  if (!value?.apiToken) throw new Error('Buzzsprout API token is required.')
  return value
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanBody(values: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      const items = value.filter(hasValue)
      if (items.length) cleaned[key] = items
      continue
    }
    cleaned[key] = value
  }
  return cleaned
}

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value))
}

function booleanDropdownValue(value: unknown): boolean | undefined {
  if (value === 'true') return true
  if (value === 'false') return false
  return undefined
}

async function buzzsproutRequest(auth: BuzzsproutAuth, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Token token=${auth.apiToken}`,
      'User-Agent': USER_AGENT,
      ...(body ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })

  const text = await response.text()
  let parsed: unknown = {}
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown
    } catch {
      parsed = { body: text }
    }
  }

  if (!response.ok) {
    const parsedObject = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as JsonObject : {}
    const message = String(parsedObject.message ?? parsedObject.error ?? (text || response.statusText))
    throw new Error(`Buzzsprout API error (${response.status}): ${message}`)
  }

  return parsed
}

function episodeBody(props: JsonObject, includeCreateDefaults: boolean): JsonObject {
  return cleanBody({
    title: props.title,
    description: props.description,
    summary: props.summary,
    artist: props.artist,
    tags: props.tags,
    published_at: props.publishedAt,
    duration: props.duration,
    guid: props.guid,
    episode_number: props.episodeNumber,
    season_number: props.seasonNumber,
    explicit: includeCreateDefaults ? props.explicit === true : booleanDropdownValue(props.explicit),
    private: includeCreateDefaults ? props.private !== false : booleanDropdownValue(props.private),
    email_user_after_audio_processed: includeCreateDefaults ? props.emailUserAfterAudioProcessed !== false : booleanDropdownValue(props.emailUserAfterAudioProcessed),
    audio_url: props.audioUrl,
    artwork_url: props.artworkUrl,
  })
}

const listPodcastsAction = createAction({
  name: 'list_podcasts',
  displayName: 'List Podcasts',
  description: 'List podcasts available to the API token.',
  auth: buzzsproutAuth,
  props: {},
  async run(context) {
    return buzzsproutRequest(getAuth(context.auth), '/podcasts.json')
  },
})

const getPodcastAction = createAction({
  name: 'get_podcast',
  displayName: 'Get Podcast',
  description: 'Get one podcast by ID from the token-accessible podcast list.',
  auth: buzzsproutAuth,
  props: {
    podcastId: Property.ShortText({ displayName: 'Podcast ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { podcastId: string }
    const podcasts = await buzzsproutRequest(getAuth(context.auth), '/podcasts.json')
    if (!Array.isArray(podcasts)) return podcasts
    const podcast = podcasts.find((item) => {
      const value = item && typeof item === 'object' ? (item as JsonObject).id : undefined
      return String(value) === String(props.podcastId)
    })
    if (!podcast) throw new Error(`Buzzsprout podcast ${props.podcastId} was not found for this token.`)
    return podcast
  },
})

const listEpisodesAction = createAction({
  name: 'list_episodes',
  displayName: 'List Episodes',
  description: 'List episodes for a Buzzsprout podcast.',
  auth: buzzsproutAuth,
  props: {
    podcastId: Property.ShortText({ displayName: 'Podcast ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { podcastId: string }
    return buzzsproutRequest(getAuth(context.auth), `/${encodeSegment(props.podcastId)}/episodes.json`)
  },
})

const getEpisodeAction = createAction({
  name: 'get_episode',
  displayName: 'Get Episode',
  description: 'Retrieve a single Buzzsprout episode.',
  auth: buzzsproutAuth,
  props: {
    podcastId: Property.ShortText({ displayName: 'Podcast ID', required: true }),
    episodeId: Property.ShortText({ displayName: 'Episode ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { podcastId: string; episodeId: string }
    return buzzsproutRequest(getAuth(context.auth), `/${encodeSegment(props.podcastId)}/episodes/${encodeSegment(props.episodeId)}.json`)
  },
})

const createEpisodeDraftAction = createAction({
  name: 'create_episode_draft',
  displayName: 'Create Episode Draft',
  description: 'Create a Buzzsprout episode with private enabled by default.',
  auth: buzzsproutAuth,
  props: {
    podcastId: Property.ShortText({ displayName: 'Podcast ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    summary: Property.LongText({ displayName: 'Summary', required: false }),
    artist: Property.ShortText({ displayName: 'Artist', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags.', required: false }),
    publishedAt: Property.ShortText({ displayName: 'Published At', description: 'ISO 8601 timestamp accepted by Buzzsprout.', required: false }),
    duration: Property.Number({ displayName: 'Duration', description: 'Duration in seconds.', required: false }),
    guid: Property.ShortText({ displayName: 'GUID', required: false }),
    episodeNumber: Property.Number({ displayName: 'Episode Number', required: false }),
    seasonNumber: Property.Number({ displayName: 'Season Number', required: false }),
    explicit: Property.Checkbox({ displayName: 'Explicit', required: false, defaultValue: false }),
    private: Property.Checkbox({ displayName: 'Private', description: 'Keep enabled to create the episode as a draft/private episode.', required: false, defaultValue: true }),
    emailUserAfterAudioProcessed: Property.Checkbox({ displayName: 'Email After Audio Processed', required: false, defaultValue: true }),
    audioUrl: Property.ShortText({ displayName: 'Audio URL', description: 'Publicly reachable audio URL. File upload is intentionally not included.', required: false }),
    artworkUrl: Property.ShortText({ displayName: 'Artwork URL', description: 'Publicly reachable artwork image URL.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject & { podcastId: string }
    const body = episodeBody(props, true)
    return buzzsproutRequest(getAuth(context.auth), `/${encodeSegment(props.podcastId)}/episodes.json`, 'POST', body)
  },
})

const updateEpisodeMetadataAction = createAction({
  name: 'update_episode_metadata',
  displayName: 'Update Episode Metadata',
  description: 'Update safe metadata fields for an existing Buzzsprout episode.',
  auth: buzzsproutAuth,
  props: {
    podcastId: Property.ShortText({ displayName: 'Podcast ID', required: true }),
    episodeId: Property.ShortText({ displayName: 'Episode ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    summary: Property.LongText({ displayName: 'Summary', required: false }),
    artist: Property.ShortText({ displayName: 'Artist', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags.', required: false }),
    publishedAt: Property.ShortText({ displayName: 'Published At', description: 'ISO 8601 timestamp accepted by Buzzsprout.', required: false }),
    duration: Property.Number({ displayName: 'Duration', description: 'Duration in seconds.', required: false }),
    guid: Property.ShortText({ displayName: 'GUID', required: false }),
    episodeNumber: Property.Number({ displayName: 'Episode Number', required: false }),
    seasonNumber: Property.Number({ displayName: 'Season Number', required: false }),
    explicit: Property.StaticDropdown({
      displayName: 'Explicit',
      required: false,
      options: { options: [{ label: 'True', value: 'true' }, { label: 'False', value: 'false' }] },
    }),
    private: Property.StaticDropdown({
      displayName: 'Private',
      required: false,
      options: { options: [{ label: 'True', value: 'true' }, { label: 'False', value: 'false' }] },
    }),
    emailUserAfterAudioProcessed: Property.StaticDropdown({
      displayName: 'Email After Audio Processed',
      required: false,
      options: { options: [{ label: 'True', value: 'true' }, { label: 'False', value: 'false' }] },
    }),
    audioUrl: Property.ShortText({ displayName: 'Audio URL', description: 'Publicly reachable audio URL. File upload is intentionally not included.', required: false }),
    artworkUrl: Property.ShortText({ displayName: 'Artwork URL', description: 'Publicly reachable artwork image URL.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject & { podcastId: string; episodeId: string }
    const body = episodeBody(props, false)
    if (!Object.keys(body).length) throw new Error('At least one episode metadata field is required.')
    return buzzsproutRequest(getAuth(context.auth), `/${encodeSegment(props.podcastId)}/episodes/${encodeSegment(props.episodeId)}.json`, 'PUT', body)
  },
})

export const buzzsprout = createPiece({
  displayName: 'Buzzsprout',
  description: 'Podcast hosting, episode publishing, and podcast metadata.',
  logoUrl: 'https://assets.buzzsprout.com/assets/home/logo_buzzsprout-2520328ab0f28350d5096cecc4bdcdfaebbf423d54c9904203580631d63c2fdd.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: buzzsproutAuth,
  actions: [
    listPodcastsAction,
    getPodcastAction,
    listEpisodesAction,
    getEpisodeAction,
    createEpisodeDraftAction,
    updateEpisodeMetadataAction,
  ],
  triggers: [],
})
