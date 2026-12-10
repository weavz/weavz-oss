import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Twitter (X) — Social media platform
// ============================================================================

const BASE_URL = 'https://api.twitter.com/2'

async function twitterRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json() as any
  if (!response.ok) throw new Error(`Twitter API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

async function getMyUserId(token: string): Promise<string> {
  const result = await twitterRequest(token, '/users/me')
  return result.data.id
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

// --- Actions ---

const createTweetAction = createAction({
  name: 'create_tweet',
  displayName: 'Create Tweet',
  description: 'Post a new tweet',
  requireAuth: true,
  props: {
    text: Property.LongText({ displayName: 'Tweet Text', description: 'Tweet content (max 280 characters)', required: true }),
    reply_to: Property.ShortText({ displayName: 'Reply To', description: 'Tweet ID to reply to', required: false }),
    quote_tweet_id: Property.ShortText({ displayName: 'Quote Tweet ID', description: 'Tweet ID to quote', required: false }),
  },
  async run(context) {
    const { text, reply_to, quote_tweet_id } = context.propsValue as any
    const token = (context.auth as any).access_token
    const body: Record<string, unknown> = { text }
    if (reply_to) body.reply = { in_reply_to_tweet_id: reply_to }
    if (quote_tweet_id) body.quote_tweet_id = quote_tweet_id
    return twitterRequest(token, '/tweets', 'POST', body)
  },
})

const searchTweetsAction = createAction({
  name: 'search_tweets',
  displayName: 'Search Tweets',
  description: 'Search for tweets using a query',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    max_results: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 10 }),
    tweet_fields: Property.ShortText({ displayName: 'Tweet Fields', description: 'Comma-separated fields', required: false, defaultValue: 'created_at,author_id,public_metrics' }),
  },
  async run(context) {
    const { query, max_results, tweet_fields } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams({ query })
    if (max_results) params.set('max_results', String(Math.min(max_results, 100)))
    if (tweet_fields) params.set('tweet.fields', tweet_fields)
    return twitterRequest(token, `/tweets/search/recent?${params}`)
  },
})

const getTweetAction = createAction({
  name: 'get_tweet',
  displayName: 'Get Tweet',
  description: 'Get a tweet by ID',
  requireAuth: true,
  props: {
    tweetId: Property.ShortText({ displayName: 'Tweet ID', required: true }),
    tweet_fields: Property.ShortText({ displayName: 'Tweet Fields', description: 'Comma-separated fields', required: false }),
  },
  async run(context) {
    const { tweetId, tweet_fields } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams()
    if (tweet_fields) params.set('tweet.fields', tweet_fields)
    const qs = params.toString() ? `?${params}` : ''
    return twitterRequest(token, `/tweets/${tweetId}${qs}`)
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get a user by username',
  requireAuth: true,
  props: {
    username: Property.ShortText({ displayName: 'Username', description: 'Twitter handle (without @)', required: true }),
    user_fields: Property.ShortText({ displayName: 'User Fields', description: 'Comma-separated fields', required: false, defaultValue: 'created_at,public_metrics,description' }),
  },
  async run(context) {
    const { username, user_fields } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams()
    if (user_fields) params.set('user.fields', user_fields)
    return twitterRequest(token, `/users/by/username/${username}?${params}`)
  },
})

const getUserByIdAction = createAction({
  name: 'get_user_by_id',
  displayName: 'Get User by ID',
  description: 'Get an X user by numeric user ID.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    user_fields: Property.ShortText({ displayName: 'User Fields', description: 'Comma-separated fields', required: false, defaultValue: 'created_at,public_metrics,description,verified' }),
  },
  async run(context) {
    const { userId, user_fields } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams()
    if (user_fields) params.set('user.fields', user_fields)
    const qs = params.toString() ? `?${params}` : ''
    return twitterRequest(token, `/users/${userId}${qs}`)
  },
})

const lookupUsersByUsernamesAction = createAction({
  name: 'lookup_users_by_usernames',
  displayName: 'Lookup Users by Usernames',
  description: 'Look up multiple X users by username.',
  requireAuth: true,
  props: {
    usernames: Property.ShortText({ displayName: 'Usernames', description: 'Comma-separated usernames without @.', required: true }),
    user_fields: Property.ShortText({ displayName: 'User Fields', description: 'Comma-separated fields', required: false, defaultValue: 'created_at,public_metrics,description,verified' }),
  },
  async run(context) {
    const { usernames, user_fields } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams()
    params.set('usernames', String(usernames).split(',').map((name) => name.trim()).filter(Boolean).join(','))
    if (user_fields) params.set('user.fields', user_fields)
    return twitterRequest(token, `/users/by?${params}`)
  },
})

const lookupUsersByIdsAction = createAction({
  name: 'lookup_users_by_ids',
  displayName: 'Lookup Users by IDs',
  description: 'Look up multiple X users by ID.',
  requireAuth: true,
  props: {
    userIds: Property.ShortText({ displayName: 'User IDs', description: 'Comma-separated user IDs.', required: true }),
    user_fields: Property.ShortText({ displayName: 'User Fields', description: 'Comma-separated fields', required: false, defaultValue: 'created_at,public_metrics,description,verified' }),
  },
  async run(context) {
    const { userIds, user_fields } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams()
    params.set('ids', String(userIds).split(',').map((id) => id.trim()).filter(Boolean).join(','))
    if (user_fields) params.set('user.fields', user_fields)
    return twitterRequest(token, `/users?${params}`)
  },
})

const getTimelineAction = createAction({
  name: 'get_timeline',
  displayName: 'Get User Timeline',
  description: 'Get tweets from a user timeline',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    max_results: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 10 }),
    tweet_fields: Property.ShortText({ displayName: 'Tweet Fields', description: 'Comma-separated fields', required: false }),
  },
  async run(context) {
    const { userId, max_results, tweet_fields } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams()
    if (max_results) params.set('max_results', String(Math.min(max_results, 100)))
    if (tweet_fields) params.set('tweet.fields', tweet_fields)
    return twitterRequest(token, `/users/${userId}/tweets?${params}`)
  },
})

const likeTweetAction = createAction({
  name: 'like_tweet',
  displayName: 'Like Tweet',
  description: 'Like a tweet',
  requireAuth: true,
  props: {
    tweetId: Property.ShortText({ displayName: 'Tweet ID', required: true }),
  },
  async run(context) {
    const { tweetId } = context.propsValue as any
    const token = (context.auth as any).access_token
    const myId = await getMyUserId(token)
    return twitterRequest(token, `/users/${myId}/likes`, 'POST', { tweet_id: tweetId })
  },
})

const unlikeTweetAction = createAction({
  name: 'unlike_tweet',
  displayName: 'Unlike Tweet',
  description: 'Remove the authenticated user\'s like from a tweet.',
  requireAuth: true,
  props: {
    tweetId: Property.ShortText({ displayName: 'Tweet ID', required: true }),
  },
  async run(context) {
    const { tweetId } = context.propsValue as any
    const token = (context.auth as any).access_token
    const myId = await getMyUserId(token)
    return twitterRequest(token, `/users/${myId}/likes/${tweetId}`, 'DELETE')
  },
})

const retweetAction = createAction({
  name: 'retweet',
  displayName: 'Retweet',
  description: 'Retweet a tweet',
  requireAuth: true,
  props: {
    tweetId: Property.ShortText({ displayName: 'Tweet ID', required: true }),
  },
  async run(context) {
    const { tweetId } = context.propsValue as any
    const token = (context.auth as any).access_token
    const myId = await getMyUserId(token)
    return twitterRequest(token, `/users/${myId}/retweets`, 'POST', { tweet_id: tweetId })
  },
})

const undoRetweetAction = createAction({
  name: 'undo_retweet',
  displayName: 'Undo Retweet',
  description: 'Remove the authenticated user\'s repost of a tweet.',
  requireAuth: true,
  props: {
    tweetId: Property.ShortText({ displayName: 'Tweet ID', required: true }),
  },
  async run(context) {
    const { tweetId } = context.propsValue as any
    const token = (context.auth as any).access_token
    const myId = await getMyUserId(token)
    return twitterRequest(token, `/users/${myId}/retweets/${tweetId}`, 'DELETE')
  },
})

const deleteTweetAction = createAction({
  name: 'delete_tweet',
  displayName: 'Delete Tweet',
  description: 'Delete a tweet owned by the authenticated user.',
  requireAuth: true,
  props: {
    tweetId: Property.ShortText({ displayName: 'Tweet ID', required: true }),
    confirmation: Property.ShortText({
      displayName: 'Confirmation',
      description: 'Type DELETE followed by the tweet ID, for example DELETE 12345.',
      required: true,
    }),
  },
  async run(context) {
    const { tweetId, confirmation } = context.propsValue as any
    requireConfirmation(confirmation, `DELETE ${tweetId}`)
    const token = (context.auth as any).access_token
    return twitterRequest(token, `/tweets/${tweetId}`, 'DELETE')
  },
})

const listLikingUsersAction = createAction({
  name: 'list_liking_users',
  displayName: 'List Liking Users',
  description: 'List users who liked a tweet.',
  requireAuth: true,
  props: {
    tweetId: Property.ShortText({ displayName: 'Tweet ID', required: true }),
    max_results: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 100 }),
    pagination_token: Property.ShortText({ displayName: 'Pagination Token', required: false }),
  },
  async run(context) {
    const { tweetId, max_results, pagination_token } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams()
    if (max_results) params.set('max_results', String(Math.min(max_results, 100)))
    if (pagination_token) params.set('pagination_token', pagination_token)
    return twitterRequest(token, `/tweets/${tweetId}/liking_users?${params}`)
  },
})

const listRetweetingUsersAction = createAction({
  name: 'list_retweeting_users',
  displayName: 'List Retweeting Users',
  description: 'List users who reposted a tweet.',
  requireAuth: true,
  props: {
    tweetId: Property.ShortText({ displayName: 'Tweet ID', required: true }),
    max_results: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 100 }),
    pagination_token: Property.ShortText({ displayName: 'Pagination Token', required: false }),
  },
  async run(context) {
    const { tweetId, max_results, pagination_token } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams()
    if (max_results) params.set('max_results', String(Math.min(max_results, 100)))
    if (pagination_token) params.set('pagination_token', pagination_token)
    return twitterRequest(token, `/tweets/${tweetId}/retweeted_by?${params}`)
  },
})

const sendDmAction = createAction({
  name: 'send_dm',
  displayName: 'Send Direct Message',
  description: 'Send a direct message to a user',
  requireAuth: true,
  props: {
    participant_id: Property.ShortText({ displayName: 'Participant ID', description: 'User ID of the recipient', required: true }),
    text: Property.LongText({ displayName: 'Message Text', required: true }),
  },
  async run(context) {
    const { participant_id, text } = context.propsValue as any
    const token = (context.auth as any).access_token
    return twitterRequest(token, '/dm_conversations', 'POST', {
      message: { text },
      participant_ids: [participant_id],
      conversation_type: 'Create',
    })
  },
})

const listFollowersAction = createAction({
  name: 'list_followers',
  displayName: 'List Followers',
  description: 'List followers of a user',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    max_results: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { userId, max_results } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams()
    if (max_results) params.set('max_results', String(Math.min(max_results, 1000)))
    return twitterRequest(token, `/users/${userId}/followers?${params}`)
  },
})

const listFollowingAction = createAction({
  name: 'list_following',
  displayName: 'List Following',
  description: 'List accounts followed by a user.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    max_results: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 100 }),
    pagination_token: Property.ShortText({ displayName: 'Pagination Token', required: false }),
  },
  async run(context) {
    const { userId, max_results, pagination_token } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams()
    if (max_results) params.set('max_results', String(Math.min(max_results, 1000)))
    if (pagination_token) params.set('pagination_token', pagination_token)
    return twitterRequest(token, `/users/${userId}/following?${params}`)
  },
})

const followUserAction = createAction({
  name: 'follow_user',
  displayName: 'Follow User',
  description: 'Follow a user from the authenticated account.',
  requireAuth: true,
  props: {
    targetUserId: Property.ShortText({ displayName: 'Target User ID', required: true }),
  },
  async run(context) {
    const { targetUserId } = context.propsValue as any
    const token = (context.auth as any).access_token
    const myId = await getMyUserId(token)
    return twitterRequest(token, `/users/${myId}/following`, 'POST', { target_user_id: targetUserId })
  },
})

const unfollowUserAction = createAction({
  name: 'unfollow_user',
  displayName: 'Unfollow User',
  description: 'Unfollow a user from the authenticated account.',
  requireAuth: true,
  props: {
    targetUserId: Property.ShortText({ displayName: 'Target User ID', required: true }),
    confirmation: Property.ShortText({
      displayName: 'Confirmation',
      description: 'Type UNFOLLOW followed by the target user ID.',
      required: true,
    }),
  },
  async run(context) {
    const { targetUserId, confirmation } = context.propsValue as any
    requireConfirmation(confirmation, `UNFOLLOW ${targetUserId}`)
    const token = (context.auth as any).access_token
    const myId = await getMyUserId(token)
    return twitterRequest(token, `/users/${myId}/following/${targetUserId}`, 'DELETE')
  },
})

const listBookmarksAction = createAction({
  name: 'list_bookmarks',
  displayName: 'List Bookmarks',
  description: 'List bookmarked tweets for the authenticated user.',
  requireAuth: true,
  props: {
    max_results: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 10 }),
    pagination_token: Property.ShortText({ displayName: 'Pagination Token', required: false }),
    tweet_fields: Property.ShortText({ displayName: 'Tweet Fields', required: false, defaultValue: 'created_at,public_metrics,author_id' }),
  },
  async run(context) {
    const { max_results, pagination_token, tweet_fields } = context.propsValue as any
    const token = (context.auth as any).access_token
    const myId = await getMyUserId(token)
    const params = new URLSearchParams()
    if (max_results) params.set('max_results', String(Math.min(max_results, 100)))
    if (pagination_token) params.set('pagination_token', pagination_token)
    if (tweet_fields) params.set('tweet.fields', tweet_fields)
    return twitterRequest(token, `/users/${myId}/bookmarks?${params}`)
  },
})

const addBookmarkAction = createAction({
  name: 'add_bookmark',
  displayName: 'Add Bookmark',
  description: 'Bookmark a tweet for the authenticated user.',
  requireAuth: true,
  props: {
    tweetId: Property.ShortText({ displayName: 'Tweet ID', required: true }),
  },
  async run(context) {
    const { tweetId } = context.propsValue as any
    const token = (context.auth as any).access_token
    const myId = await getMyUserId(token)
    return twitterRequest(token, `/users/${myId}/bookmarks`, 'POST', { tweet_id: tweetId })
  },
})

const removeBookmarkAction = createAction({
  name: 'remove_bookmark',
  displayName: 'Remove Bookmark',
  description: 'Remove a tweet bookmark for the authenticated user.',
  requireAuth: true,
  props: {
    tweetId: Property.ShortText({ displayName: 'Tweet ID', required: true }),
  },
  async run(context) {
    const { tweetId } = context.propsValue as any
    const token = (context.auth as any).access_token
    const myId = await getMyUserId(token)
    return twitterRequest(token, `/users/${myId}/bookmarks/${tweetId}`, 'DELETE')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Twitter API v2',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /tweets/12345)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', description: 'Required for non-GET custom API calls.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { method, path, body, queryParams, confirmMutation } = context.propsValue as any
    if (method !== 'GET' && confirmMutation !== true) throw new Error('Confirm Mutation must be checked for non-GET custom API calls.')
    const token = (context.auth as any).access_token
    const params = queryParams ? '?' + new URLSearchParams(queryParams).toString() : ''
    return twitterRequest(token, `${path}${params}`, method, body ?? undefined)
  },
})

// --- Triggers ---

const newMentionTrigger = createTrigger({
  name: 'new_mention',
  displayName: 'New Mention',
  description: 'Triggers when the user is mentioned in a tweet',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', description: 'Your Twitter user ID', required: true }),
  },
  sampleData: { data: [{ id: '123', text: '@user Hello!', created_at: '2025-01-01T00:00:00.000Z' }] },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const { userId } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()

    const params = new URLSearchParams({
      'tweet.fields': 'created_at,author_id,public_metrics',
      start_time: lastPoll,
      max_results: '100',
    })

    const result = await twitterRequest(token, `/users/${userId}/mentions?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())

    const mentions = result.data || []
    return mentions.map((m: Record<string, unknown>) => ({ ...m, _triggerEvent: 'new_mention' }))
  },
})

const newFollowerTrigger = createTrigger({
  name: 'new_follower',
  displayName: 'New Follower',
  description: 'Triggers when a new user follows you',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', description: 'Your Twitter user ID', required: true }),
  },
  sampleData: { data: [{ id: '456', name: 'New Follower', username: 'newfollower' }] },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const { userId } = context.propsValue as any
    const result = await twitterRequest(token, `/users/${userId}/followers?max_results=1000`)
    const followerIds = (result.data || []).map((f: any) => f.id)
    await context.store.put('knownFollowers', JSON.stringify(followerIds))
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const { userId } = context.propsValue as any

    const result = await twitterRequest(token, `/users/${userId}/followers?max_results=1000`)
    const currentFollowers = result.data || []
    const currentIds = currentFollowers.map((f: any) => f.id)

    const stored = await context.store.get('knownFollowers') as string | null
    const knownIds = new Set<string>(stored ? JSON.parse(stored) : [])

    const newFollowers = currentFollowers.filter((f: any) => !knownIds.has(f.id))
    await context.store.put('knownFollowers', JSON.stringify(currentIds))

    return newFollowers.map((f: Record<string, unknown>) => ({ ...f, _triggerEvent: 'new_follower' }))
  },
})

const newDmTrigger = createTrigger({
  name: 'new_dm',
  displayName: 'New Direct Message',
  description: 'Triggers when a new direct message is received',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { data: [{ id: '789', text: 'Hello!', event_type: 'MessageCreate', created_at: '2025-01-01T00:00:00.000Z' }] },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()

    const params = new URLSearchParams({
      'dm_event.fields': 'id,text,event_type,created_at,sender_id,participant_ids',
      max_results: '100',
    })

    const result = await twitterRequest(token, `/dm_events?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())

    const events = result.data || []
    const cutoff = new Date(lastPoll).getTime()
    return events
      .filter((e: any) => new Date(e.created_at).getTime() > cutoff)
      .map((e: Record<string, unknown>) => ({ ...e, _triggerEvent: 'new_dm' }))
  },
})

const newUserTweetTrigger = createTrigger({
  name: 'new_user_tweet',
  displayName: 'New User Tweet',
  description: 'Triggers when a selected X user publishes a new tweet.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  sampleData: { id: '123', text: 'New update', created_at: '2025-01-01T00:00:00.000Z' },
  async onEnable(context) {
    await context.store.put('lastUserTweetPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastUserTweetPoll')
  },
  async run(context) {
    const token = (context.auth as any).access_token
    const { userId } = context.propsValue as any
    const lastPoll = (await context.store.get('lastUserTweetPoll') as string) || new Date(0).toISOString()
    const params = new URLSearchParams({
      'tweet.fields': 'created_at,author_id,public_metrics',
      start_time: lastPoll,
      max_results: '100',
    })
    const result = await twitterRequest(token, `/users/${userId}/tweets?${params}`)
    await context.store.put('lastUserTweetPoll', new Date().toISOString())
    return (result.data || []).map((tweet: Record<string, unknown>) => ({ ...tweet, _triggerEvent: 'new_user_tweet' }))
  },
})

const newSearchMatchTrigger = createTrigger({
  name: 'new_search_match',
  displayName: 'New Search Match',
  description: 'Triggers when a new recent-search result matches a query.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
  },
  sampleData: { id: '123', text: 'Matched tweet', created_at: '2025-01-01T00:00:00.000Z' },
  async onEnable(context) {
    await context.store.put('lastSearchPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastSearchPoll')
  },
  async run(context) {
    const token = (context.auth as any).access_token
    const { query } = context.propsValue as any
    const lastPoll = (await context.store.get('lastSearchPoll') as string) || new Date(0).toISOString()
    const params = new URLSearchParams({
      query,
      'tweet.fields': 'created_at,author_id,public_metrics',
      start_time: lastPoll,
      max_results: '100',
    })
    const result = await twitterRequest(token, `/tweets/search/recent?${params}`)
    await context.store.put('lastSearchPoll', new Date().toISOString())
    return (result.data || []).map((tweet: Record<string, unknown>) => ({ ...tweet, _triggerEvent: 'new_search_match' }))
  },
})

// --- Piece ---

export const twitter = createPiece({
  displayName: 'Twitter (X)',
  description: 'Social media platform for posting, searching, and engaging with tweets',
  logoUrl: 'https://weavz.io/integrations/twitter.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.OAuth2({
    displayName: 'Twitter OAuth2',
    required: true,
    authUrl: 'https://twitter.com/i/oauth2/authorize',
    tokenUrl: 'https://api.twitter.com/2/oauth2/token',
    scope: [
      'tweet.read',
      'tweet.write',
      'users.read',
      'follows.read',
      'follows.write',
      'dm.read',
      'dm.write',
      'like.read',
      'like.write',
      'bookmark.read',
      'bookmark.write',
      'offline.access',
    ],
  }),
  actions: [
    createTweetAction, searchTweetsAction, getTweetAction,
    getUserAction, getUserByIdAction, lookupUsersByUsernamesAction,
    lookupUsersByIdsAction, getTimelineAction, deleteTweetAction,
    likeTweetAction, unlikeTweetAction, listLikingUsersAction,
    retweetAction, undoRetweetAction, listRetweetingUsersAction,
    sendDmAction, listFollowersAction, listFollowingAction,
    followUserAction, unfollowUserAction, listBookmarksAction,
    addBookmarkAction, removeBookmarkAction,
    customApiCallAction,
  ],
  triggers: [newMentionTrigger, newFollowerTrigger, newDmTrigger, newUserTweetTrigger, newSearchMatchTrigger],
})
