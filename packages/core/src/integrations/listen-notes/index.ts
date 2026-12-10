import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://listen-api.listennotes.com/api/v2'

const auth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'Listen Notes Podcast API key.',
  required: true,
})

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const qs = params.toString()
  return `${path}${qs ? `?${qs}` : ''}`
}

async function listenNotesRequest(authValue: unknown, path: string, params: JsonObject = {}): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, params)}`, {
    headers: { Accept: 'application/json', 'X-ListenAPI-Key': secretTextValue(authValue, 'Listen Notes API key') },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Listen Notes API error (${response.status}): ${text || response.statusText}`)
  return data
}

function searchResults(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const results = (data as JsonObject).results
  return Array.isArray(results) ? results.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item)) : []
}

function resultKey(item: JsonObject): string {
  const podcast = item.podcast
  const podcastId = podcast && typeof podcast === 'object' && !Array.isArray(podcast) ? (podcast as JsonObject).id : undefined
  return String(item.id ?? podcastId ?? item.title_original ?? item.title_highlighted ?? '')
}

const searchAction = createAction({
  name: 'search',
  displayName: 'Search Podcasts And Episodes',
  description: 'Search Listen Notes podcasts, episodes, and podcast metadata by people, places, or topics.',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'Query', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: false,
      options: { options: [
        { label: 'Podcast Or Episode', value: '' },
        { label: 'Episode', value: 'episode' },
        { label: 'Podcast', value: 'podcast' },
        { label: 'Curated', value: 'curated' },
      ] },
    }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    language: Property.ShortText({ displayName: 'Language', description: 'ISO language code.', required: false }),
    sortByDate: Property.Checkbox({ displayName: 'Sort By Date', required: false, defaultValue: false }),
    publishedBefore: Property.Number({ displayName: 'Published Before', description: 'Unix milliseconds.', required: false }),
    publishedAfter: Property.Number({ displayName: 'Published After', description: 'Unix milliseconds.', required: false }),
    onlyIn: Property.ShortText({ displayName: 'Only In', description: 'Comma-separated title,description,author,audio.', required: false }),
    genreIds: Property.ShortText({ displayName: 'Genre IDs', required: false }),
    safeMode: Property.Checkbox({ displayName: 'Safe Mode', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return listenNotesRequest(context.auth, '/search', {
      q: props.query,
      type: props.type,
      offset: props.offset,
      language: props.language,
      sort_by_date: props.sortByDate ? 1 : undefined,
      published_before: props.publishedBefore,
      published_after: props.publishedAfter,
      only_in: props.onlyIn,
      genre_ids: props.genreIds,
      safe_mode: props.safeMode === false ? 0 : 1,
    })
  },
})

const getPodcastAction = createAction({
  name: 'get_podcast',
  displayName: 'Get Podcast',
  description: 'Get a Listen Notes podcast by ID, with optional episode page controls.',
  requireAuth: true,
  props: {
    podcastId: Property.ShortText({ displayName: 'Podcast ID', required: true }),
    nextEpisodePubDate: Property.Number({ displayName: 'Next Episode Pub Date', description: 'Pagination timestamp from prior response.', required: false }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      options: { options: [
        { label: 'Recent First', value: 'recent_first' },
        { label: 'Oldest First', value: 'oldest_first' },
      ] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return listenNotesRequest(context.auth, `/podcasts/${encodeURIComponent(String(props.podcastId))}`, {
      next_episode_pub_date: props.nextEpisodePubDate,
      sort: props.sort,
    })
  },
})

const getEpisodeAction = createAction({
  name: 'get_episode',
  displayName: 'Get Episode',
  description: 'Get one Listen Notes episode by ID.',
  requireAuth: true,
  props: {
    episodeId: Property.ShortText({ displayName: 'Episode ID', required: true }),
  },
  async run(context) {
    const { episodeId } = context.propsValue as { episodeId: string }
    return listenNotesRequest(context.auth, `/episodes/${encodeURIComponent(episodeId)}`)
  },
})

const bestPodcastsAction = createAction({
  name: 'best_podcasts',
  displayName: 'Best Podcasts',
  description: 'Get Listen Notes recommended podcasts by genre, region, and page.',
  requireAuth: true,
  props: {
    genreId: Property.Number({ displayName: 'Genre ID', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    region: Property.ShortText({ displayName: 'Region', description: 'Two-letter country/region code.', required: false }),
    safeMode: Property.Checkbox({ displayName: 'Safe Mode', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return listenNotesRequest(context.auth, '/best_podcasts', {
      genre_id: props.genreId,
      page: props.page ?? 1,
      region: props.region,
      safe_mode: props.safeMode === false ? 0 : 1,
    })
  },
})

const justListenAction = createAction({
  name: 'just_listen',
  displayName: 'Just Listen',
  description: 'Return one random podcast episode from Listen Notes.',
  requireAuth: true,
  props: {
    genreId: Property.Number({ displayName: 'Genre ID', required: false }),
    language: Property.ShortText({ displayName: 'Language', required: false }),
    safeMode: Property.Checkbox({ displayName: 'Safe Mode', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return listenNotesRequest(context.auth, '/just_listen', {
      genre_id: props.genreId,
      language: props.language,
      safe_mode: props.safeMode === false ? 0 : 1,
    })
  },
})

const newSearchResultsTrigger = createTrigger({
  name: 'new_search_results',
  displayName: 'New Search Results',
  description: 'Poll Listen Notes search sorted by date and emit newly seen result IDs after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'Query', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: false,
      defaultValue: 'episode',
      options: { options: [
        { label: 'Episode', value: 'episode' },
        { label: 'Podcast', value: 'podcast' },
      ] },
    }),
    language: Property.ShortText({ displayName: 'Language', required: false }),
    safeMode: Property.Checkbox({ displayName: 'Safe Mode', required: false, defaultValue: true }),
  },
  sampleData: { id: 'episode-id', title_original: 'Example podcast episode' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await listenNotesRequest(context.auth, '/search', {
      q: props.query,
      type: props.type ?? 'episode',
      language: props.language,
      sort_by_date: 1,
      safe_mode: props.safeMode === false ? 0 : 1,
    })
    await context.store.put('seenIds', searchResults(data).map(resultKey).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await listenNotesRequest(context.auth, '/search', {
      q: props.query,
      type: props.type ?? 'episode',
      language: props.language,
      sort_by_date: 1,
      safe_mode: props.safeMode === false ? 0 : 1,
    })
    const items = searchResults(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    await context.store.put('seenIds', items.map(resultKey).filter(Boolean))
    return items.filter(item => !seen.has(resultKey(item)))
  },
})

export const listenNotes = createPiece({
  displayName: 'Listen Notes',
  description: 'Search podcasts and episodes, retrieve podcast details, and monitor new podcast search results.',
  logoUrl: 'https://weavz.io/integrations/listen-notes.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [searchAction, getPodcastAction, getEpisodeAction, bestPodcastsAction, justListenAction],
  triggers: [newSearchResultsTrigger],
})
