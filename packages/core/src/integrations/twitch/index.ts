import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.twitch.tv/helix'

async function twitchRequest(accessToken: string, path: string, method = 'GET', body?: Record<string, unknown>) {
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
    throw new Error(`Twitch API error (${response.status}): ${error}`)
  }
  return response.json()
}

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get information about a Twitch user by login name or ID',
  requireAuth: true,
  props: {
    login: Property.ShortText({
      displayName: 'Username (Login)',
      description: 'Twitch username/login to look up. Leave blank to get the authenticated user.',
      required: false,
    }),
    userId: Property.ShortText({
      displayName: 'User ID',
      description: 'Twitch user ID to look up',
      required: false,
    }),
  },
  async run(context) {
    const { login, userId } = context.propsValue as unknown as { login?: string; userId?: string }
    const params = new URLSearchParams()
    if (login) params.set('login', login)
    if (userId) params.set('id', userId)
    return twitchRequest((context.auth as unknown as { access_token: string }).access_token, `/users?${params}`)
  },
})

const getChannelInfoAction = createAction({
  name: 'get_channel_info',
  displayName: 'Get Channel Info',
  description: 'Get information about a Twitch channel',
  requireAuth: true,
  props: {
    broadcasterId: Property.ShortText({
      displayName: 'Broadcaster ID',
      description: 'The numeric user ID of the broadcaster/channel',
      required: true,
    }),
  },
  async run(context) {
    const { broadcasterId } = context.propsValue as unknown as { broadcasterId: string }
    const params = new URLSearchParams()
    params.set('broadcaster_id', broadcasterId)
    return twitchRequest((context.auth as unknown as { access_token: string }).access_token, `/channels?${params}`)
  },
})

const getStreamsAction = createAction({
  name: 'get_streams',
  displayName: 'Get Streams',
  description: 'Get information about active live streams',
  requireAuth: true,
  props: {
    userLogin: Property.ShortText({
      displayName: 'Username (Login)',
      description: 'Filter by Twitch username',
      required: false,
    }),
    userId: Property.ShortText({
      displayName: 'User ID',
      description: 'Filter by Twitch user ID',
      required: false,
    }),
    gameName: Property.ShortText({
      displayName: 'Game Name',
      description: 'Filter streams by game/category name',
      required: false,
    }),
    first: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { userLogin, userId, gameName, first } = context.propsValue as unknown as {
      userLogin?: string; userId?: string; gameName?: string; first?: number
    }
    const params = new URLSearchParams()
    if (userLogin) params.set('user_login', userLogin)
    if (userId) params.set('user_id', userId)
    if (gameName) params.set('game_name', gameName)
    params.set('first', String(first ?? 20))
    return twitchRequest((context.auth as unknown as { access_token: string }).access_token, `/streams?${params}`)
  },
})

const getClipsAction = createAction({
  name: 'get_clips',
  displayName: 'Get Clips',
  description: 'Get clip information for a broadcaster or game',
  requireAuth: true,
  props: {
    broadcasterId: Property.ShortText({
      displayName: 'Broadcaster ID',
      description: 'Get clips from this broadcaster',
      required: false,
    }),
    gameId: Property.ShortText({
      displayName: 'Game ID',
      description: 'Get clips for this game',
      required: false,
    }),
    clipId: Property.ShortText({
      displayName: 'Clip ID',
      description: 'Get a specific clip by ID',
      required: false,
    }),
    first: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { broadcasterId, gameId, clipId, first } = context.propsValue as unknown as {
      broadcasterId?: string; gameId?: string; clipId?: string; first?: number
    }
    const params = new URLSearchParams()
    if (broadcasterId) params.set('broadcaster_id', broadcasterId)
    if (gameId) params.set('game_id', gameId)
    if (clipId) params.set('id', clipId)
    params.set('first', String(first ?? 20))
    return twitchRequest((context.auth as unknown as { access_token: string }).access_token, `/clips?${params}`)
  },
})

const searchChannelsAction = createAction({
  name: 'search_channels',
  displayName: 'Search Channels',
  description: 'Search Twitch channels by query string',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    liveOnly: Property.StaticDropdown({
      displayName: 'Live Only',
      required: false,
      options: {
        options: [
          { label: 'All', value: 'false' },
          { label: 'Live Only', value: 'true' },
        ],
      },
      defaultValue: 'false',
    }),
    first: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { query, liveOnly, first } = context.propsValue as unknown as { query: string; liveOnly?: string; first?: number }
    const params = new URLSearchParams()
    params.set('query', query)
    if (liveOnly === 'true') params.set('live_only', 'true')
    params.set('first', String(first ?? 20))
    return twitchRequest((context.auth as unknown as { access_token: string }).access_token, `/search/channels?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Twitch Helix API',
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
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return twitchRequest((context.auth as unknown as { access_token: string }).access_token, path, method, body ?? undefined)
  },
})

const streamOnlineTrigger = createTrigger({
  name: 'stream_online',
  displayName: 'Stream Goes Online',
  description: 'Triggers when a specified Twitch channel goes live',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    userLogin: Property.ShortText({
      displayName: 'Username (Login)',
      description: 'The Twitch username to monitor for going live',
      required: true,
    }),
  },
  sampleData: {
    id: '12345678901234',
    user_id: '98765',
    user_login: 'some_streamer',
    user_name: 'Some_Streamer',
    game_id: '21779',
    game_name: 'League of Legends',
    type: 'live',
    title: 'Playing ranked games!',
    viewer_count: 1234,
    started_at: '2024-06-01T10:00:00Z',
    language: 'en',
    thumbnail_url: 'https://static-cdn.jtvnw.net/previews-ttv/live_user_some_streamer-{width}x{height}.jpg',
    is_mature: false,
  },
  async onEnable(context) {
    await context.store.put('wasLive', false)
  },
  async onDisable(_context) { /* no cleanup needed */ },
  async run(context) {
    const { userLogin } = context.propsValue as unknown as { userLogin: string }
    const wasLive = (await context.store.get('wasLive')) as boolean | null

    const params = new URLSearchParams()
    params.set('user_login', userLogin)
    const data = await twitchRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/streams?${params}`,
    ) as { data?: Array<{ type: string }> }

    const streams = data.data ?? []
    const isLive = streams.length > 0 && streams[0].type === 'live'

    await context.store.put('wasLive', isLive)

    // Only trigger when channel transitions from offline to live
    if (isLive && !wasLive) {
      return streams
    }

    return []
  },
})

export const twitch = createPiece({
  displayName: 'Twitch',
  description: 'Live streaming platform — manage channels, streams, clips, and viewer data',
  logoUrl: 'https://weavz.io/integrations/twitch.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Twitch account',
    required: true,
    authUrl: 'https://id.twitch.tv/oauth2/authorize',
    tokenUrl: 'https://id.twitch.tv/oauth2/token',
    scope: ['user:read:email', 'channel:read:stream_key'],
  }),
  actions: [
    getUserAction,
    getChannelInfoAction,
    getStreamsAction,
    getClipsAction,
    searchChannelsAction,
    customApiCallAction,
  ],
  triggers: [streamOnlineTrigger],
})
