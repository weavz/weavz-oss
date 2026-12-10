import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const LASTFM_API_ROOT = 'https://ws.audioscrobbler.com/2.0/'

type LastfmParams = Record<string, string | number | boolean | undefined | null>

function setOptionalParam(params: URLSearchParams, key: string, value: string | number | boolean | undefined | null) {
  if (value === undefined || value === null || value === '') return
  params.set(key, typeof value === 'boolean' ? (value ? '1' : '0') : String(value))
}

function requireAny(values: Array<[string, unknown]>, message: string) {
  if (!values.some(([, value]) => value !== undefined && value !== null && value !== '')) {
    throw new Error(message)
  }
}

function requirePairOrMbid(first: unknown, second: unknown, mbid: unknown, message: string) {
  const hasMbid = mbid !== undefined && mbid !== null && mbid !== ''
  const hasPair = first !== undefined && first !== null && first !== '' && second !== undefined && second !== null && second !== ''
  if (!hasMbid && !hasPair) throw new Error(message)
}

async function lastfmRequest(apiKey: string, method: string, inputParams: LastfmParams = {}) {
  const params = new URLSearchParams({
    method,
    api_key: apiKey,
    format: 'json',
  })

  for (const [key, value] of Object.entries(inputParams)) {
    setOptionalParam(params, key, value)
  }

  const response = await fetch(`${LASTFM_API_ROOT}?${params}`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'User-Agent': 'Weavz/1.0 (https://weavz.io)',
    },
  })

  const text = await response.text()
  let data: unknown
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = text
  }

  if (!response.ok) {
    throw new Error(`Last.fm API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }

  if (data && typeof data === 'object' && 'error' in data) {
    const errorData = data as { error?: number; message?: string }
    throw new Error(`Last.fm API error (${errorData.error ?? 'unknown'}): ${errorData.message ?? 'Unknown error'}`)
  }

  return data
}

const paginationProps = {
  limit: Property.Number({
    displayName: 'Limit',
    description: 'Number of results to fetch per page.',
    required: false,
    defaultValue: 30,
  }),
  page: Property.Number({
    displayName: 'Page',
    description: 'Page number to fetch.',
    required: false,
    defaultValue: 1,
  }),
}

const autocorrectProp = Property.Checkbox({
  displayName: 'Autocorrect',
  description: 'Ask Last.fm to correct misspelled artist, album, or track names.',
  required: false,
  defaultValue: true,
})

const userPeriodProp = Property.StaticDropdown({
  displayName: 'Period',
  description: 'Time period for a user top chart.',
  required: false,
  defaultValue: 'overall',
  options: {
    options: [
      { label: 'Overall', value: 'overall' },
      { label: '7 Days', value: '7day' },
      { label: '1 Month', value: '1month' },
      { label: '3 Months', value: '3month' },
      { label: '6 Months', value: '6month' },
      { label: '12 Months', value: '12month' },
    ],
  },
})

const searchArtistAction = createAction({
  name: 'search_artist',
  displayName: 'Search Artist',
  description: 'Search Last.fm artists by name and return relevance-ranked matches.',
  requireAuth: true,
  props: {
    artist: Property.ShortText({ displayName: 'Artist', description: 'Artist name to search for.', required: true }),
    ...paginationProps,
  },
  async run(context) {
    const { artist, limit, page } = context.propsValue as unknown as { artist: string; limit?: number; page?: number }
    return lastfmRequest(context.auth as unknown as string, 'artist.search', { artist, limit, page })
  },
})

const searchTrackAction = createAction({
  name: 'search_track',
  displayName: 'Search Track',
  description: 'Search Last.fm tracks by title, optionally narrowed by artist.',
  requireAuth: true,
  props: {
    track: Property.ShortText({ displayName: 'Track', description: 'Track title to search for.', required: true }),
    artist: Property.ShortText({ displayName: 'Artist', description: 'Optional artist name to narrow the search.', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const { track, artist, limit, page } = context.propsValue as unknown as {
      track: string; artist?: string; limit?: number; page?: number
    }
    return lastfmRequest(context.auth as unknown as string, 'track.search', { track, artist, limit, page })
  },
})

const getArtistInfoAction = createAction({
  name: 'get_artist_info',
  displayName: 'Get Artist Info',
  description: 'Get Last.fm artist metadata, stats, tags, similar artists, and a short biography.',
  requireAuth: true,
  props: {
    artist: Property.ShortText({ displayName: 'Artist', description: 'Artist name. Required unless MBID is provided.', required: false }),
    mbid: Property.ShortText({ displayName: 'MusicBrainz ID', description: 'MusicBrainz artist ID. Required unless Artist is provided.', required: false }),
    lang: Property.ShortText({ displayName: 'Language', description: 'Optional ISO 639 alpha-2 biography language code.', required: false }),
    username: Property.ShortText({ displayName: 'Username', description: 'Optional Last.fm username for user-specific playcount context.', required: false }),
    autocorrect: autocorrectProp,
  },
  async run(context) {
    const { artist, mbid, lang, username, autocorrect } = context.propsValue as unknown as {
      artist?: string; mbid?: string; lang?: string; username?: string; autocorrect?: boolean
    }
    requireAny([['artist', artist], ['mbid', mbid]], 'Provide either Artist or MusicBrainz ID.')
    return lastfmRequest(context.auth as unknown as string, 'artist.getInfo', { artist, mbid, lang, username, autocorrect })
  },
})

const getSimilarArtistsAction = createAction({
  name: 'get_similar_artists',
  displayName: 'Get Similar Artists',
  description: 'Get artists similar to a Last.fm artist.',
  requireAuth: true,
  props: {
    artist: Property.ShortText({ displayName: 'Artist', description: 'Artist name. Required unless MBID is provided.', required: false }),
    mbid: Property.ShortText({ displayName: 'MusicBrainz ID', description: 'MusicBrainz artist ID. Required unless Artist is provided.', required: false }),
    autocorrect: autocorrectProp,
    limit: Property.Number({ displayName: 'Limit', description: 'Number of similar artists to fetch.', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const { artist, mbid, autocorrect, limit } = context.propsValue as unknown as {
      artist?: string; mbid?: string; autocorrect?: boolean; limit?: number
    }
    requireAny([['artist', artist], ['mbid', mbid]], 'Provide either Artist or MusicBrainz ID.')
    return lastfmRequest(context.auth as unknown as string, 'artist.getSimilar', { artist, mbid, autocorrect, limit })
  },
})

const getArtistTopTracksAction = createAction({
  name: 'get_artist_top_tracks',
  displayName: 'Get Artist Top Tracks',
  description: 'Get the top tracks for a Last.fm artist.',
  requireAuth: true,
  props: {
    artist: Property.ShortText({ displayName: 'Artist', description: 'Artist name. Required unless MBID is provided.', required: false }),
    mbid: Property.ShortText({ displayName: 'MusicBrainz ID', description: 'MusicBrainz artist ID. Required unless Artist is provided.', required: false }),
    autocorrect: autocorrectProp,
    ...paginationProps,
  },
  async run(context) {
    const { artist, mbid, autocorrect, limit, page } = context.propsValue as unknown as {
      artist?: string; mbid?: string; autocorrect?: boolean; limit?: number; page?: number
    }
    requireAny([['artist', artist], ['mbid', mbid]], 'Provide either Artist or MusicBrainz ID.')
    return lastfmRequest(context.auth as unknown as string, 'artist.getTopTracks', { artist, mbid, autocorrect, limit, page })
  },
})

const getArtistTopAlbumsAction = createAction({
  name: 'get_artist_top_albums',
  displayName: 'Get Artist Top Albums',
  description: 'Get the top albums for a Last.fm artist.',
  requireAuth: true,
  props: {
    artist: Property.ShortText({ displayName: 'Artist', description: 'Artist name. Required unless MBID is provided.', required: false }),
    mbid: Property.ShortText({ displayName: 'MusicBrainz ID', description: 'MusicBrainz artist ID. Required unless Artist is provided.', required: false }),
    autocorrect: autocorrectProp,
    ...paginationProps,
  },
  async run(context) {
    const { artist, mbid, autocorrect, limit, page } = context.propsValue as unknown as {
      artist?: string; mbid?: string; autocorrect?: boolean; limit?: number; page?: number
    }
    requireAny([['artist', artist], ['mbid', mbid]], 'Provide either Artist or MusicBrainz ID.')
    return lastfmRequest(context.auth as unknown as string, 'artist.getTopAlbums', { artist, mbid, autocorrect, limit, page })
  },
})

const getTrackInfoAction = createAction({
  name: 'get_track_info',
  displayName: 'Get Track Info',
  description: 'Get Last.fm track metadata, stats, tags, album data, and a short wiki summary.',
  requireAuth: true,
  props: {
    track: Property.ShortText({ displayName: 'Track', description: 'Track title. Required with Artist unless MBID is provided.', required: false }),
    artist: Property.ShortText({ displayName: 'Artist', description: 'Artist name. Required with Track unless MBID is provided.', required: false }),
    mbid: Property.ShortText({ displayName: 'MusicBrainz ID', description: 'MusicBrainz track ID. Required unless Track and Artist are provided.', required: false }),
    username: Property.ShortText({ displayName: 'Username', description: 'Optional Last.fm username for user-specific playcount context.', required: false }),
    autocorrect: autocorrectProp,
  },
  async run(context) {
    const { track, artist, mbid, username, autocorrect } = context.propsValue as unknown as {
      track?: string; artist?: string; mbid?: string; username?: string; autocorrect?: boolean
    }
    requirePairOrMbid(track, artist, mbid, 'Provide either MusicBrainz ID or both Track and Artist.')
    return lastfmRequest(context.auth as unknown as string, 'track.getInfo', { track, artist, mbid, username, autocorrect })
  },
})

const getAlbumInfoAction = createAction({
  name: 'get_album_info',
  displayName: 'Get Album Info',
  description: 'Get Last.fm album metadata, tracks, tags, and a short wiki summary.',
  requireAuth: true,
  props: {
    album: Property.ShortText({ displayName: 'Album', description: 'Album name. Required with Artist unless MBID is provided.', required: false }),
    artist: Property.ShortText({ displayName: 'Artist', description: 'Artist name. Required with Album unless MBID is provided.', required: false }),
    mbid: Property.ShortText({ displayName: 'MusicBrainz ID', description: 'MusicBrainz album ID. Required unless Album and Artist are provided.', required: false }),
    lang: Property.ShortText({ displayName: 'Language', description: 'Optional ISO 639 alpha-2 wiki language code.', required: false }),
    username: Property.ShortText({ displayName: 'Username', description: 'Optional Last.fm username for user-specific playcount context.', required: false }),
    autocorrect: autocorrectProp,
  },
  async run(context) {
    const { album, artist, mbid, lang, username, autocorrect } = context.propsValue as unknown as {
      album?: string; artist?: string; mbid?: string; lang?: string; username?: string; autocorrect?: boolean
    }
    requirePairOrMbid(album, artist, mbid, 'Provide either MusicBrainz ID or both Album and Artist.')
    return lastfmRequest(context.auth as unknown as string, 'album.getInfo', { album, artist, mbid, lang, username, autocorrect })
  },
})

const getUserRecentTracksAction = createAction({
  name: 'get_user_recent_tracks',
  displayName: 'Get User Recent Tracks',
  description: 'Get recent tracks from a public Last.fm user profile.',
  requireAuth: true,
  props: {
    user: Property.ShortText({ displayName: 'Username', description: 'Last.fm username.', required: true }),
    from: Property.Number({ displayName: 'From Timestamp', description: 'Optional Unix timestamp lower bound.', required: false }),
    to: Property.Number({ displayName: 'To Timestamp', description: 'Optional Unix timestamp upper bound.', required: false }),
    extended: Property.Checkbox({ displayName: 'Extended Artist Data', description: 'Include extended artist data when available.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Number of recent tracks to fetch per page. Defaults to 50.', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', description: 'Page number to fetch.', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { user, from, to, extended, limit, page } = context.propsValue as unknown as {
      user: string; from?: number; to?: number; extended?: boolean; limit?: number; page?: number
    }
    return lastfmRequest(context.auth as unknown as string, 'user.getRecentTracks', { user, from, to, extended, limit, page })
  },
})

const getUserTopArtistsAction = createAction({
  name: 'get_user_top_artists',
  displayName: 'Get User Top Artists',
  description: 'Get the top artists listened to by a public Last.fm user.',
  requireAuth: true,
  props: {
    user: Property.ShortText({ displayName: 'Username', description: 'Last.fm username.', required: true }),
    period: userPeriodProp,
    limit: Property.Number({ displayName: 'Limit', description: 'Number of artists to fetch per page. Defaults to 50.', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', description: 'Page number to fetch.', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { user, period, limit, page } = context.propsValue as unknown as {
      user: string; period?: string; limit?: number; page?: number
    }
    return lastfmRequest(context.auth as unknown as string, 'user.getTopArtists', { user, period, limit, page })
  },
})

const getUserTopTracksAction = createAction({
  name: 'get_user_top_tracks',
  displayName: 'Get User Top Tracks',
  description: 'Get the top tracks listened to by a public Last.fm user.',
  requireAuth: true,
  props: {
    user: Property.ShortText({ displayName: 'Username', description: 'Last.fm username.', required: true }),
    period: userPeriodProp,
    limit: Property.Number({ displayName: 'Limit', description: 'Number of tracks to fetch per page. Defaults to 50.', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', description: 'Page number to fetch.', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { user, period, limit, page } = context.propsValue as unknown as {
      user: string; period?: string; limit?: number; page?: number
    }
    return lastfmRequest(context.auth as unknown as string, 'user.getTopTracks', { user, period, limit, page })
  },
})

const getChartTopArtistsAction = createAction({
  name: 'get_chart_top_artists',
  displayName: 'Get Chart Top Artists',
  description: 'Get the global Last.fm top artists chart.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Number of artists to fetch per page. Defaults to 50.', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', description: 'Page number to fetch.', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { limit, page } = context.propsValue as unknown as { limit?: number; page?: number }
    return lastfmRequest(context.auth as unknown as string, 'chart.getTopArtists', { limit, page })
  },
})

const getChartTopTracksAction = createAction({
  name: 'get_chart_top_tracks',
  displayName: 'Get Chart Top Tracks',
  description: 'Get the global Last.fm top tracks chart.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Number of tracks to fetch per page. Defaults to 50.', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', description: 'Page number to fetch.', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { limit, page } = context.propsValue as unknown as { limit?: number; page?: number }
    return lastfmRequest(context.auth as unknown as string, 'chart.getTopTracks', { limit, page })
  },
})

export const lastfm = createPiece({
  displayName: 'Last.fm',
  description: 'Music discovery, artist, track, album, chart, and public listening-history data from Last.fm',
  logoUrl: 'https://weavz.io/integrations/lastfm.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Last.fm API key from the Last.fm API account page.',
    required: true,
  }),
  actions: [
    searchArtistAction,
    searchTrackAction,
    getArtistInfoAction,
    getSimilarArtistsAction,
    getArtistTopTracksAction,
    getArtistTopAlbumsAction,
    getTrackInfoAction,
    getAlbumInfoAction,
    getUserRecentTracksAction,
    getUserTopArtistsAction,
    getUserTopTracksAction,
    getChartTopArtistsAction,
    getChartTopTracksAction,
  ],
  triggers: [],
})
